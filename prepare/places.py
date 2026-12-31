"""Hospitals, fire stations, schools and people for western North Carolina, saved for the other steps.

    python places.py WORK_FOLDER HOSPITALS.csv RELEASED VISITS.csv

The two files are Medicare's; ``gravel.services.us.emergency_departments`` says where to get them.
"""
import pickle
import sys
from pathlib import Path

import western_nc as wnc
from gravel.services import us

work, medicare, released, visits = sys.argv[1:5]
hospitals = wnc.emergency_only(wnc.load_hospitals(), medicare, released, visits)
others = {kind: us.facilities(wnc.AREA, services=kind) for kind in ("fire_station", "school")}
people = wnc.load_people()
with open(Path(work) / "places.pkl", "wb") as file:
    pickle.dump((hospitals, people, others), file)
print(len(hospitals), "hospitals;", {k: len(f) for k, f in others.items()}, len(people.table), "Census points")
