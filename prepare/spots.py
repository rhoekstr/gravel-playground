"""Find where each service and Census point meets the roads.

    python spots.py WORK_FOLDER ROADS.osm.pbf
"""
import pickle
import sys
from pathlib import Path

import western_nc as wnc
from gravel.services._network import RoadSnapper

work = Path(sys.argv[1])
graph, _ = wnc.load_roads(sys.argv[2])
places, people = pickle.load(open(work / "places.pkl", "rb"))
snapper = RoadSnapper(graph)
spots = {}
for what, found in dict(places, people=people).items():
    hit = snapper.attach(found.table["lat"], found.table["lon"], 2000.0 if what == "people" else 500.0)
    spots[what] = (hit.edge, hit.along, hit.distance_m)
    print(what, len(found.table), "attached", int(hit.ok.sum()))
pickle.dump(spots, open(work / "spots.pkl", "wb"))
