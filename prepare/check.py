"""Ask Gravel, on the full road map, the questions the tests ask the page.

Writes for several sets of closed roads, the minutes from every Census
point to each service, and trips between random junctions.

    python check.py WORK_FOLDER ROADS.osm.pbf FLOOD_FOLDER SEED RUN ANSWERS.json [PART PARTS]

PARTS splits the work, to run at the same time; tests/answers-*.json are read together.
"""
import json
import pickle
import sys
import warnings
from pathlib import Path

import numpy as np
import shapely

import gravel
import western_nc as wnc
from gravel import FailureSampler, services
from gravel.services._network import RoadClosures, road_arrays, road_ids

warnings.simplefilter("ignore")
work, seed, run = Path(sys.argv[1]), int(sys.argv[4]), int(sys.argv[5])
graph, tags = wnc.load_roads(sys.argv[2])
source, target, weight = road_arrays(graph)
flood = dict(zip(("open", "all"), wnc.flood_chances(graph, tags, sys.argv[3])))
twins = np.asarray(FailureSampler(graph, np.zeros(graph.edge_count), pair_directions=True).twins, np.int64)
road = road_ids(graph, twins)
packed = pickle.load(open(work / "packed.pkl", "rb"))
hospitals, people, others = pickle.load(open(work / "places.pkl", "rb"))
everything = services.combine(hospitals, *others.values())


def lottery(count, seed):
    """The page's random numbers, one per road, in Python."""
    m = 0xFFFFFFFF
    state = (np.uint64((seed * 0x9E3779B9) & m) ^ np.uint64(0x5BD1E995))
    s = (state + np.arange(1, count + 1, dtype=np.uint64) * np.uint64(0x6D2B79F5)) & np.uint64(m)
    mul = lambda a, b: (a * b) & np.uint64(m)
    t = mul(s ^ (s >> np.uint64(15)), s | np.uint64(1))
    t = t ^ ((t + mul(t ^ (t >> np.uint64(7)), t | np.uint64(61))) & np.uint64(m))
    return ((t ^ (t >> np.uint64(14))) & np.uint64(m)).astype(float) / 4294967296


def random_closures(share, draw):
    luck = np.ones(road.max() + 1)
    luck[packed["roads"]] = lottery(len(packed["roads"]), draw)
    return luck[road] < share


scenes = [dict(cause="nothing")]
masks = [np.zeros(len(source), bool)]
for bridges in ("open", "all"):
    for level in (1, 0.5):
        scenes.append(dict(cause="flood", bridges=bridges, level=level))
        masks.append(RoadClosures(graph, twins, flood[bridges] * level).draw(seed, run))
for share, draw in ((0.02, 1), (0.1, 7)):
    scenes.append(dict(cause="random", share=share, seed=draw))
    masks.append(random_closures(share, draw))

# Roads someone closed by hand, on top of a flood. The page knows them by their place in packed["roads"].
names = np.asarray(tags.get("name"))
wanted = np.isin(names, ["Great Smoky Mountains Expressway", "Main Street"])
hand = np.flatnonzero(np.isin(packed["roads"], road[wanted]))
scenes.append(dict(cause="flood", bridges="open", level=1, hand=hand.tolist()))
masks.append(masks[1] | np.isin(road, packed["roads"][hand]))

lines = json.load(open(work / "lines.json"))["counties"]
county = {f["properties"]["GEOID"]: shapely.geometry.shape(f["geometry"]) for f in lines}
coords = np.asarray(graph.node_coordinates(), float)
points = shapely.points(coords[:, ::-1])
usable = np.zeros(graph.node_count, bool)
usable[packed["nodes"]] = True  # junctions the page has
spot_edge, spot_along, _ = pickle.load(open(work / "spots.pkl", "rb"))["people"]


codes = sorted(county)
outside = []
for code in codes:
    shapely.prepare(county[code])
    outside.append(np.flatnonzero(usable & ~shapely.contains(county[code], points)))


def stuck(mask):
    """People in each county with no open route to any junction outside it.

    Roads are followed backward from one extra node per county, joined to every junction outside it.
    """
    first, w = graph.node_count, np.where(mask, np.inf, weight)
    extra = np.repeat(np.arange(first, first + len(codes)), [len(o) for o in outside])
    back = gravel.Graph.from_coo(first + len(codes), np.r_[target, extra].astype(np.uint32),
                                 np.r_[source, np.concatenate(outside)].astype(np.uint32),
                                 np.r_[w, np.zeros(len(extra))])
    totals = {}
    for k, code in enumerate(codes):
        out = np.asarray(gravel.dijkstra(back, first + k).distances) < 1e12
        totals[code] = 0
        for row, e, f in zip(people.table.itertuples(), spot_edge.tolist(), spot_along.tolist()):
            if str(row.id)[:5] != code or e < 0:
                continue
            a, b = source[e], target[e]
            free = (out[a] if f <= 0 else out[b] if f >= 1 else
                    not mask[e] and (out[b] or (twins[e] >= 0 and out[a])))
            totals[code] += 0 if free else int(row.population)
    return totals


rng = np.random.default_rng(5)
starts, ends = rng.integers(0, len(packed["nodes"]), (2, 40))
part, parts = (int(v) for v in sys.argv[7:9]) if len(sys.argv) > 7 else (0, 1)
out = []
for scene, mask in list(zip(scenes, masks, strict=True))[part::parts]:
    shut = mask.any()
    result = services.access(graph, everything, people, **(dict(closed=mask) if shut else {}))
    table = result.to_frame().replace({"service": {"emergency_department": "hospital"}})
    minutes = {s: [None if np.isnan(v) else round(float(v), 4) for v in t["minutes_after" if shut else "minutes_before"]]
               for s, t in table.groupby("service", sort=False)}
    # The nearest place with these roads closed. The table only names the nearest on a normal day.
    names = everything.table["name"].to_numpy(object)
    index = {s.replace("emergency_department", "hospital"): v for s, v in
             (result._nearest_after if shut else result._nearest_before).items()}
    nearest = {s: [None if m is None else str(names[k]) for m, k in zip(minutes[s], np.ravel(index[s]).tolist(), strict=True)]
               for s in minutes}
    left = stuck(mask)
    w = np.where(mask, np.inf, weight)
    open_roads = gravel.Graph.from_coo(graph.node_count, source.astype(np.uint32), target.astype(np.uint32), w)
    trips = []
    for a, b in zip(starts.tolist(), ends.tolist()):
        time = np.asarray(gravel.dijkstra(open_roads, int(packed["nodes"][a])).distances)[packed["nodes"][b]]
        trips.append([a, b, round(float(time), 3) if np.isfinite(time) and time < 1e12 else None])
    out.append(dict(scene=scene, closed=int(mask.sum()), minutes=minutes, nearest=nearest, stuck=left, trips=trips))
    print(str(scene)[:80], int(mask.sum()), {k: sum(v is None for v in m) for k, m in minutes.items()},
          sum(t[2] is None for t in trips), flush=True)
json.dump(dict(gravel=gravel.__version__, scenes=out), open(sys.argv[6], "w"), separators=(",", ":"))
