"""Turn the full western North Carolina road map into the small file the page loads.

Runs of road between junctions become one segment wherever every piece shares the same chance of
flooding, so every travel time and every flood closure stays exactly as Gravel has it.

    python roads.py WORK_FOLDER ROADS.osm.pbf FLOOD_FOLDER
"""
import json
import pickle
import sys
import time
from pathlib import Path

import numpy as np

import western_nc as wnc  # from Gravel's examples folder
from gravel import FailureSampler
from gravel.services._network import RoadSnapper, road_arrays, road_ids, usable_edges

work = Path(sys.argv[1])
start = time.time()


def say(*words):
    print(f"[{time.time() - start:.0f}s]", *words, flush=True)


graph, tags = wnc.load_roads(sys.argv[2])
source, target, weight = road_arrays(graph)
coords = np.asarray(graph.node_coordinates(), float)
n = graph.node_count
twins = np.asarray(FailureSampler(graph, np.zeros(graph.edge_count), pair_directions=True).twins, np.int64)
road = road_ids(graph, twins)
usable = usable_edges(graph)
say("roads", road.max() + 1, "edges without a way back", (twins < 0).sum(), "unusable", (~usable).sum())
both = twins >= 0
assert np.allclose(weight[both], weight[twins[both]]), "the two directions differ"

bridge = np.asarray(wnc.osm.elevated_edges(tags), bool)
chances = [np.asarray(p, float) for p in wnc.flood_chances(graph, tags, sys.argv[3])]
chances = [np.maximum(p, np.where(both, p[twins], 0)) for p in chances]
say("flood chances", [np.unique(np.round(p, 4)).tolist()[:8] for p in chances])

# Each usable piece once. Pieces that run one way keep their direction.
one = np.flatnonzero(((twins > np.arange(len(twins))) | (twins < 0)) & usable)
oneway = twins[one] < 0
u, v = source[one], target[one]
highway = np.asarray(tags.get("highway"))[one]
name = np.asarray(tags.get("name"))[one]
ref = np.asarray(tags.get("ref"))[one]
kind = np.full(len(one), 3, np.int8)
for rank, words in enumerate([("motorway", "trunk", "primary", "motorway_link", "trunk_link"),
                              ("secondary", "tertiary", "primary_link", "secondary_link", "tertiary_link"),
                              ("residential", "unclassified", "living_street", "road")]):
    kind[np.isin(highway, words)] = rank
kind[highway == "service"] = 3
look = np.unique(np.column_stack([
    road[one], np.round(chances[0][one] * 1000), np.round(chances[1][one] * 1000), bridge[one], oneway]).astype(np.int64),
    axis=0, return_inverse=True)[1].reshape(-1)

# Keep a node unless exactly two pieces meet there and both look the same.
pieces = np.bincount(u, minlength=n) + np.bincount(v, minlength=n)
low, high = np.full(n, np.iinfo(np.int64).max), np.full(n, -1)
for end in (u, v):
    np.minimum.at(low, end, look)
    np.maximum.at(high, end, look)
keep = (pieces > 0) & ((pieces != 2) | (low != high) | (np.bincount(u[u == v], minlength=n) > 0))
# Two one-way pieces join only if one arrives and the other leaves.
leaving = np.bincount(u[oneway], minlength=n)
arriving = np.bincount(v[oneway], minlength=n)
keep |= (pieces == 2) & (leaving != arriving)

at = [[] for _ in range(n)]
for i, (a, b) in enumerate(zip(u.tolist(), v.tolist())):
    at[a].append(i)
    if a != b:
        at[b].append(i)
used = np.zeros(len(one), bool)
U, V, KEEP = u.tolist(), v.tolist(), keep.tolist()
chains = []


def follow(node, piece):
    path, line = [node], []
    while True:
        used[piece] = True
        line.append(piece)
        node = V[piece] if U[piece] == node else U[piece]
        path.append(node)
        if KEEP[node]:
            break
        onward = [p for p in at[node] if not used[p]]
        if not onward:
            break
        piece = onward[0]
    chains.append((path, line))


ONEWAY = oneway.tolist()
for node in np.flatnonzero(keep).tolist():
    for piece in at[node]:
        if not used[piece] and not (ONEWAY[piece] and U[piece] != node):  # follow traffic
            follow(node, piece)
for piece in range(len(one)):  # loops with no junction at all
    if not used[piece]:
        KEEP[U[piece]] = keep[U[piece]] = True
        follow(U[piece], piece)
say("segments", len(chains), "from pieces", len(one))
assert used.all()
W = weight[one]
print("time check", W.sum(), sum(W[line].sum() for _, line in chains))
pickle.dump(dict(chains=chains, one=one, W=W, road=road[one], kind=kind, name=name, ref=ref,
                 bridge=bridge[one], open=chances[0][one], all=chances[1][one], coords=coords,
                 keep=keep, oneway=oneway, u=u, v=v, twins=twins, road_total=int(road.max()) + 1),
            open(work / "segments.pkl", "wb"))
say("saved")
places = pickle.load(open(work / "places.pkl", "rb"))
snapper = RoadSnapper(graph)
hospitals, people, others = places
from gravel.services import combine
spots = {}
for what, table in dict(hospital=hospitals.table, people=people.table,
                        **{k: f.table for k, f in others.items()}).items():
    found = snapper.attach(table["lat"], table["lon"], 2000.0 if what == "people" else 500.0)
    spots[what] = (found.edge, found.along, found.distance_m)
    say(what, len(table), "attached", int(found.ok.sum()))
pickle.dump(spots, open(work / "spots.pkl", "wb"))
