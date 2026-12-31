"""Write the files the page loads: site/data/roads.gz and site/data/area.json.

    python pack.py WORK_FOLDER SITE_DATA_FOLDER SEED RUN
"""
import gzip
import json
import pickle
import sys
import time
from collections import Counter
from pathlib import Path

import numpy as np
import shapely

work, out = Path(sys.argv[1]), Path(sys.argv[2])
seed, run = int(sys.argv[3]), int(sys.argv[4])
start = time.time()


def say(*words):
    print(f"[{time.time() - start:.0f}s]", *words, flush=True)


def varints(values):
    """Whole numbers, small ones in fewer bytes."""
    values = np.asarray(values, np.uint64)
    parts = []
    for shift in range(5):
        parts.append(((values >> np.uint64(7 * shift)) & np.uint64(127)).astype(np.uint8))
    parts = np.stack(parts, 1)
    size = 1 + sum((values >= (1 << (7 * k))).astype(int) for k in range(1, 5))
    col = np.arange(5)
    parts[col[None, :] < (size - 1)[:, None]] |= 128
    return parts[col[None, :] < size[:, None]].tobytes()


def signed(values):
    values = np.asarray(values, np.int64)
    return varints((values << 1) ^ (values >> 63))


d = pickle.load(open(work / "segments.pkl", "rb"))
say("loaded")
chains, W, coords = d["chains"], d["W"], d["coords"]
E5 = np.round(coords * 1e5).astype(np.int64)
first_piece = np.array([line[0] for _, line in chains])
road = d["road"][first_piece]
heads = np.array([path[0] for path, _ in chains])
tails = np.array([path[-1] for path, _ in chains])

# Roads in rows from north to south, so neighbors sit together in the file.
place = np.full(d["road_total"], np.iinfo(np.int64).max)
cell = (3600000 - E5[heads, 0]) // 3000 * 100000 + (E5[heads, 1] + 8450000) // 500
np.minimum.at(place, road, cell)
order = np.lexsort((np.arange(len(road)), road, place[road]))
chains = [chains[i] for i in order]
road, heads, tails, first_piece = road[order], heads[order], tails[order], first_piece[order]

number = {}
for a, b in zip(heads.tolist(), tails.tolist()):
    number.setdefault(a, len(number))
    number.setdefault(b, len(number))
nodes = np.array(list(number))
a = np.array([number[x] for x in heads.tolist()])
b = np.array([number[x] for x in tails.tolist()])
seconds = np.array([W[line].sum() for _, line in chains])
levels = np.array([0, .25, .85, .9])
flood = [np.argmin(np.abs(d[k][first_piece][:, None] - levels), 1) for k in ("open", "all")]
for k, f in zip(("open", "all"), flood):
    assert np.allclose(levels[f], d[k][first_piece]), "an unexpected flood chance"
flags = (d["kind"][first_piece] | d["bridge"][first_piece].astype(int) << 2 | flood[0] << 3
         | flood[1] << 5 | d["oneway"][first_piece].astype(int) << 7).astype(np.uint8)

starts = np.flatnonzero(np.r_[True, road[1:] != road[:-1]])
per_road = np.diff(np.r_[starts, len(road)])
assert len(starts) == len(np.unique(road)), "a road is split in the file"
luck = np.random.default_rng([seed, run]).random(d["road_total"])[road[starts]]
risky = np.maximum.reduceat(flood[1], starts) > 0
draw = np.minimum((luck * 65536).astype(np.int64), 65535)
for f in flood:  # rounding must not change what closes
    assert np.array_equal((draw / 65536)[np.repeat(np.arange(len(starts)), per_road)] < levels[f],
                          luck[np.repeat(np.arange(len(starts)), per_road)] < levels[f])

names = []
for s, size in zip(starts.tolist(), per_road.tolist()):
    tally = Counter()
    for _, line in chains[s:s + size]:
        p = line[len(line) // 2]
        tally[str(d["name"][p]) or str(d["ref"][p])] += len(line)
    names.append(tally.most_common(1)[0][0])
common = [n for n, _ in Counter(names).most_common()]
spell = {n: i for i, n in enumerate(common)}
say("roads", len(starts), "segments", len(road), "nodes", len(nodes), "names", len(common))

# Shapes, straightened by up to about 5 meters.
sizes = np.array([len(path) for path, _ in chains])
flat = np.concatenate([path for path, _ in chains])
lines = shapely.linestrings(coords[flat][:, ::-1], indices=np.repeat(np.arange(len(sizes)), sizes))
thin = shapely.simplify(lines, 5e-5, preserve_topology=False)
points, which = shapely.get_coordinates(thin, return_index=True)
count = np.bincount(which, minlength=len(sizes))
# A closed loop can flatten to nothing useful; two points are always there.
assert (count >= 2).all()
q = np.round(points[:, ::-1] * 1e5).astype(np.int64)
head = np.r_[0, np.cumsum(count)[:-1]]
inner = np.ones(len(q), bool)
inner[head] = inner[np.cumsum(count) - 1] = False
step = np.diff(q, axis=0, prepend=q[:1])[inner]
say("shape points", inner.sum())

fresh = np.maximum.accumulate(np.column_stack([np.maximum(a, 0), b]).ravel())
before = np.r_[-1, fresh[:-1]].reshape(-1, 2)
streams = dict(
    lat=signed(np.diff(E5[nodes, 0], prepend=0)), lon=signed(np.diff(E5[nodes, 1], prepend=0)),
    a=varints(before[:, 0] + 1 - a), b=varints(before[:, 1] + 1 - b),
    time=varints(np.round(seconds * 100)), flags=flags.tobytes(), per_road=varints(per_road),
    draw=draw[risky].astype("<u2").tobytes(), name=varints([spell[n] for n in names]),
    inner=varints(count - 2), dlat=signed(step[:, 0]), dlon=signed(step[:, 1]),
    names="\n".join(common).encode())

lines_file = json.load(open(work / "lines.json"))
shapes = {f["properties"]["GEOID"]: shapely.geometry.shape(f["geometry"]) for f in lines_file["counties"]}
county = np.zeros(len(nodes), np.uint8)
pts = shapely.points(coords[nodes][:, ::-1])
for i, (_, shape) in enumerate(sorted(shapes.items())):
    shapely.prepare(shape)
    county[shapely.contains(shape, pts)] = i + 1
streams["county"] = county.tobytes()
head = dict(nodes=len(nodes), segments=len(road), roads=len(starts), points=int(inner.sum()),
            levels=levels.tolist(), streams=[[k, len(v)] for k, v in streams.items()])
text = json.dumps(head).encode()
blob = len(text).to_bytes(4, "little") + text + b"".join(streams.values())
(out / "roads.gz").write_bytes(gzip.compress(blob, 9, mtime=0))
for k, v in streams.items():
    print(f"   {k}: {len(gzip.compress(v, 6)) / 1e6:.2f} MB")
say("roads.gz", (out / "roads.gz").stat().st_size / 1e6, "MB")

pickle.dump(dict(roads=road[starts], nodes=nodes), open(work / "packed.pkl", "wb"))

# Where each place meets the roads: segment, share of the way along it, and node if it is at one.
slot = np.full(len(d["one"]), -1)
offset, along_flip = np.zeros(len(slot)), np.zeros(len(slot), bool)
for i, (path, line) in enumerate(chains):
    at = 0.0
    for k, p in enumerate(line):
        slot[p], offset[p] = i, at
        along_flip[p] = d["u"][p] != path[k]
        at += W[p]
piece_of = np.full(len(d["twins"]), -1)
piece_of[d["one"]] = np.arange(len(d["one"]))
paired = d["one"][d["twins"][d["one"]] >= 0]
spots = pickle.load(open(work / "spots.pkl", "rb"))


def where(kind):
    edge, along, _ = spots[kind]
    rows = []
    for e, f in zip(edge.tolist(), along.tolist()):
        if e < 0:
            rows.append(None)
            continue
        p = piece_of[e]
        if p < 0:
            p, f = piece_of[d["twins"][e]], 1 - f
        if along_flip[p]:
            f = 1 - f
        s = slot[p]
        at = (offset[p] + f * W[p]) / seconds[s] if seconds[s] else 0.0
        node = int(a[s]) if at * seconds[s] < 1e-6 else int(b[s]) if (1 - at) * seconds[s] < 1e-6 else -1
        rows.append([int(s), round(float(at), 6), node])
    return rows


answers = {k: pickle.load(open(work / f"answers_{k}.pkl", "rb"))[0] for k in ("open", "all")}
hospitals, people, others = pickle.load(open(work / "places.pkl", "rb"))
KIND = dict(hospital="emergency_department")  # Gravel's name for it
services = {}
for key, table in dict(hospital=hospitals, fire_station=others["fire_station"], school=others["school"]).items():
    t = table.table
    runs = [pickle.load(open(work / f"answers_{k}.pkl", "rb"))[1] for k in ("open", "all")]
    average = []
    for f in runs:
        f = f[f["service"] == KIND.get(key, key)]
        average.append(round(float((f["cut_off"] / f["people"]).mean()), 4))
    services[key] = dict(average=average, runs=len(f), source=sorted(set(t["source"])), date=str(t["date"].max()), places=[
        [str(n), round(float(y), 5), round(float(x), 5), w]
        for n, y, x, w in zip(t["name"], t["lat"], t["lon"], where(key)) if w])
ids = sorted(shapes)
folks = []
for row, w in zip(people.table.itertuples(), where("people")):
    sim = {}
    for key in services:
        got = []
        for k in ("open", "all"):
            f = answers[k]
            hit = f[(f["id"].astype(str) == str(row.id)) & (f["service"] == KIND.get(key, key))].iloc[0]
            got.append(None if np.isnan(hit["cut_off"]) else round(float(hit["cut_off"]), 3))
        sim[key] = got
    folks.append([round(float(row.lat), 5), round(float(row.lon), 5), int(row.population),
                  ids.index(str(row.id)[:5]) + 1, w, sim])
towns = sorted([t["BASENAME"], round(float(t["INTPTLAT"]), 5), round(float(t["INTPTLON"]), 5),
                {"37": "NC", "13": "GA", "45": "SC", "47": "TN"}[t["STATE"]]] for t in lines_file["towns"])
rings = []
for g in ids:
    shape = shapely.simplify(shapes[g], 0.0005)
    parts = getattr(shape, "geoms", [shape])
    rings.append([[[round(x, 4), round(y, 4)] for x, y in p.exterior.coords] for p in parts])
info = {f["properties"]["GEOID"]: f["properties"]["BASENAME"] for f in lines_file["counties"]}
json.dump(dict(name="Western North Carolina", box=[-84.4, 34.85, -82.45, 35.85], seed=seed, run=run,
               counties=[dict(name=info[g], rings=r) for g, r in zip(ids, rings)], services=services,
               people=folks, towns=towns, people_source=[str(people.source), str(people.date)]),
          open(out / "area.json", "w"), separators=(",", ":"))
say("area.json", (out / "area.json").stat().st_size / 1e6, "MB; people", sum(f[2] for f in folks))
