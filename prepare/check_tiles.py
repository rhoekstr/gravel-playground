"""Ask Gravel the questions the tests ask the page about the national tiles, on the same roads.

    python check_tiles.py ROADS.osm.pbf PLACES.tsv TILE_FOLDER ANSWERS.json [west south east north]

ROADS is the same area cut from OpenStreetMap, without driveways, parking aisles and drive-throughs.
A box keeps only the people inside it, for areas where the roads go on past the edge of the tiles.
"""
import json
import subprocess
import sys
import warnings
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

import gravel
from gravel import FailureSampler, services
from gravel.datasets import osm
from gravel.services._network import road_arrays, road_ids

warnings.simplefilter("ignore")
KINDS = {"E": "emergency", "H": "hospital", "F": "fire_station", "L": "police", "S": "school"}
pbf, places_file, tiles, answers = sys.argv[1:5]
box = [float(v) for v in sys.argv[5:9]] or [-180, -90, 180, 90]
page = json.loads(subprocess.run(["node", Path(__file__).with_name("describe.mjs"), tiles],
                                 capture_output=True, check=True, text=True).stdout)
graph, tags = osm.load_with_metadata(pbf)
source, target, weight = road_arrays(graph)
coords = np.asarray(graph.node_coordinates(), float)[:, ::-1]  # longitude, latitude
twins = np.asarray(FailureSampler(graph, np.zeros(graph.edge_count), pair_directions=True).twins, np.int64)
road = road_ids(graph, twins)

# Match each road on the page to Gravel's by its two ends and its length.
once = np.flatnonzero((twins > np.arange(len(twins))) | (twins < 0))
ends = np.concatenate([source[once], target[once]])
pairs = np.unique(np.column_stack([np.tile(road[once], 2), ends]), axis=0, return_counts=True)
tips = [[] for _ in range(road.max() + 1)]
for (r, node), times in zip(pairs[0].tolist(), pairs[1].tolist(), strict=True):
    if times % 2:
        tips[r].append(node)
seconds = np.bincount(road[once], weights=weight[once], minlength=len(tips))
junction = np.bincount(ends, minlength=graph.node_count) != 2
for node, r in zip(ends.tolist(), np.tile(road[once], 2).tolist(), strict=True):
    if not tips[r] and junction[node]:
        tips[r] = [node, node]  # a loop back to one junction
keys, rows = [], []
for r, t in enumerate(tips):
    if len(t) == 2:
        for a, b in (t, t[::-1]):
            keys.append([*coords[a], *coords[b]])
            rows.append(r)
tree, rows, mine = cKDTree(np.array(keys)), np.array(rows), np.array(page["roads"])
number = np.full(len(tips), -1)
taken = np.zeros(len(mine), bool)
for k, near in enumerate(tree.query_ball_point(mine[:, :4], 6e-5)):
    options = [r for r in set(rows[near].tolist()) if abs(seconds[r] - mine[k, 4]) < 0.05 + 0.002 * mine[k, 4]]
    if len(options) == 1 and number[options[0]] < 0:  # two alike could be swapped, so those stay open
        number[options[0]] = k
        taken[k] = True
print(f"{taken.sum():,} of {len(mine):,} page roads matched; Gravel has {len(tips):,}")

records = {}
for line in open(places_file):
    kind, lon, lat, _, *rest = line.rstrip("\n").split("\t")
    if kind in KINDS:
        records.setdefault(KINDS[kind], []).append((float(lat), float(lon), rest[0]))
area = [coords[:, 0].min() - 0.05, coords[:, 1].min() - 0.05, coords[:, 0].max() + 0.05, coords[:, 1].max() + 0.05]
rows = [dict(id=f"{s} {i}", service=s, name=n, lat=a, lon=o) for s, found in records.items()
        for i, (a, o, n) in enumerate(found) if area[0] < o < area[2] and area[1] < a < area[3]]
places = services.Facilities.from_records(rows, source="places.tsv", date="2026-12-31")
who = [i for i, (lat, lon, _, _) in enumerate(page["people"]) if box[0] <= lon <= box[2] and box[1] <= lat <= box[3]]
exact = {}  # the tiles round coordinates to about a meter, which could tip a home onto the next street
for line in open(places_file):
    if line.startswith("P\t"):
        lon, lat = map(float, line.split("\t")[1:3])
        exact[f"{lat:.5f} {lon:.5f}"] = (lat, lon)
spot = {i: exact[f"{page['people'][i][0]:.5f} {page['people'][i][1]:.5f}"] for i in who}
people = services.Population.from_records(
    [dict(id=str(i), lat=spot[i][0], lon=spot[i][1], population=page["people"][i][2]) for i in who],
    source="2020 Census", date="2020-04-01")
print(len(rows), "places,", len(who), "groups of people")


def lottery(count, seed):
    """The page's random numbers, one per road, in Python."""
    m = np.uint64(0xFFFFFFFF)
    state = np.uint64((seed * 0x9E3779B9) & 0xFFFFFFFF) ^ np.uint64(0x5BD1E995)
    s = (state + np.arange(1, count + 1, dtype=np.uint64) * np.uint64(0x6D2B79F5)) & m
    t = ((s ^ (s >> np.uint64(15))) * (s | np.uint64(1))) & m
    t = t ^ ((t + (((t ^ (t >> np.uint64(7))) * (t | np.uint64(61))) & m)) & m)
    return ((t ^ (t >> np.uint64(14))) & m).astype(float) / 4294967296


def draw(seed):
    """Each tile has its own numbers."""
    keys = [(*map(int, key.split("_")), count) for key, count in page["tiles"]]
    return np.concatenate([lottery(count, (seed + x * 73856093 + y * 19349663) & 0xFFFFFFFF) for x, y, count in keys])


scenes = []
for share, seed in ((0, 1), (0.02, 1), (0.05, 2), (0.15, 3)):
    luck = draw(seed)
    closed = (number[road] >= 0) & (np.append(luck, 1)[number[road]] < share)
    result = services.access(graph, places, people, **(dict(closed=closed) if closed.any() else {}))
    minutes = {s: [None if np.isnan(v) else round(float(v), 4) for v in t["minutes_after" if closed.any() else "minutes_before"]]
               for s, t in result.to_frame().groupby("service", sort=False)}
    scenes.append(dict(share=share, seed=seed, minutes=minutes))
    print(share, int(closed.sum()), {s: sum(v is None for v in m) for s, m in minutes.items()}, flush=True)
json.dump(dict(gravel=gravel.__version__, people=who, open=np.flatnonzero(~taken).tolist(), scenes=scenes), open(answers, "w"), separators=(",", ":"))
