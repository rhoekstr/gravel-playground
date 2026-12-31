"""Services and people for western North Carolina, saved for the other steps.

    python places.py WORK_FOLDER HOSPITALS.csv RELEASED VISITS.csv

The two files are Medicare's; ``gravel.services.us.emergency_departments`` says where to get them.
"""
import pickle
import sys
from pathlib import Path

import western_nc as wnc
from gravel.services import Facilities, us

work, medicare, released, visits = sys.argv[1:5]
hospitals = wnc.load_hospitals()
emergency = wnc.emergency_only(hospitals, medicare, released, visits).table
emergency = Facilities.from_records(emergency.assign(id="emergency " + emergency["id"]))  # ids must differ
places = dict(emergency=emergency, hospital=hospitals,
              **{kind: us.facilities(wnc.AREA, services=kind) for kind in ("fire_station", "police", "school")})
people = wnc.load_people()
with open(Path(work) / "places.pkl", "wb") as file:
    pickle.dump((places, people), file)
print({k: len(f) for k, f in places.items()}, len(people.table), "Census points")
