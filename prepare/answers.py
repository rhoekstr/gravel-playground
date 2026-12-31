"""Gravel's own answers for the flood, which the page shows and is tested against.

    python answers.py WORK_FOLDER ROADS.osm.pbf FLOOD_FOLDER open|all RUNS
"""
import pickle
import sys
import time
import warnings
from pathlib import Path

import numpy as np

import western_nc as wnc
from gravel import services

warnings.simplefilter("ignore")
work, which, runs = Path(sys.argv[1]), sys.argv[4], int(sys.argv[5])
start = time.time()
graph, tags = wnc.load_roads(sys.argv[2])
chance = wnc.flood_chances(graph, tags, sys.argv[3])[which == "all"]
hospitals, people, others = pickle.load(open(work / "places.pkl", "rb"))
everything = services.combine(hospitals, *others.values())
result = services.access(graph, everything, people, edge_probabilities=chance, runs=runs, seed=1,
                         time_limits=[15, 30, 60])
places, each = result.to_frame(), result.runs_frame()
pickle.dump((places, each), open(work / f"answers_{which}.pkl", "wb"))
print(f"[{time.time() - start:.0f}s]", places.columns.tolist(), each.columns.tolist())
each["share"] = each["cut_off"] / each["people"]
print(each.groupby("service")["share"].describe())
