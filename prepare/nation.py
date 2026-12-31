"""Services, people and town names for the whole United States, for tiles.cpp to put on the roads.

    python nation.py WORK_FOLDER HOSPITALS.csv RELEASED VISITS.csv

The two files are Medicare's; ``gravel.services.us.emergency_departments`` says where to get them.
Each source is downloaded once and kept in WORK_FOLDER.
"""
import json
import pickle
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import western_nc as wnc  # from Gravel's examples folder
from gravel.services import us

EVERYWHERE = (-179.9, 18, -65, 72)
STATES = {f"{k:02}" for k in range(1, 57)}
CENSUS = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Census2020/MapServer/"
PLACES = (26, 28)  # incorporated places, and other places the Census names

work, medicare, released, visits = Path(sys.argv[1]), *sys.argv[2:5]


def saved(name, make):
    file = work / f"{name}.pkl"
    if not file.exists():
        file.write_bytes(pickle.dumps(make()))
    return pickle.loads(file.read_bytes())


def towns():
    found = []
    for layer in PLACES:
        while True:
            query = dict(where="1=1", outFields="GEOID,BASENAME,STATE,POP100,INTPTLAT,INTPTLON", f="json",
                         returnGeometry="false", orderByFields="GEOID", resultRecordCount=5000,
                         resultOffset=sum(t["layer"] == layer for t in found))
            request = Request(f"{CENSUS}{layer}/query?{urlencode(query)}", headers={"User-Agent": "gravel-playground"})
            with urlopen(request, timeout=120) as reply:
                more = json.load(reply)["features"]
            if not more:
                break
            found += [dict(f["attributes"], layer=layer) for f in more]
    return found


def corrected(hospitals):
    """The hospitals we looked up for western North Carolina, as Gravel's examples have them."""
    table = hospitals.table.set_index("id")
    if "fcbdeb8a-8dd2-42ef-bd2c-49fb7e75c1a4" not in table.index:
        return hospitals
    return hospitals.correct(
        "52ee0be4-1d20-4c3b-bccf-cd14c476e8f7", 35.19275, -83.35977, address="124 One Center Court, Franklin, NC 28734",
        source="Mission Health, location from OpenStreetMap", date="2026-12-25", note="Moved in September 2022",
    ).close("fcbdeb8a-8dd2-42ef-bd2c-49fb7e75c1a4", source="North Carolina Health News", date="2024-11-30", note="Closed for good")


with ThreadPoolExecutor(6) as pool:
    jobs = {k: pool.submit(saved, k, lambda k=k: us.facilities(EVERYWHERE, services=k, timeout=120))
            for k in ("hospital", "fire_station", "police", "school")}
    jobs["people"] = pool.submit(saved, "people", lambda: us.population(EVERYWHERE))
    jobs["towns"] = pool.submit(saved, "towns", towns)
    got = {k: j.result() for k, j in jobs.items()}

got["hospital"] = corrected(got["hospital"])
emergency = wnc.emergency_only(got["hospital"], medicare, released, visits)


def clean(text):
    return " ".join(str(text).split())


rows = []
for kind, places in dict(H=got["hospital"], E=emergency, F=got["fire_station"], L=got["police"], S=got["school"]).items():
    for p in places.table.itertuples():
        rows.append((kind, p.lon, p.lat, 500, clean(p.name)))
for p in got["people"].table.itertuples():
    if str(p.id)[:2] in STATES and p.population > 0:
        rows.append(("P", p.lon, p.lat, 2000, int(p.population), str(p.id)[:5]))
for t in got["towns"]:
    if t["STATE"] in STATES:
        rows.append(("T", float(t["INTPTLON"]), float(t["INTPTLAT"]), 0, int(t["POP100"] or 0), clean(t["BASENAME"])))
with open(work / "places.tsv", "w") as file:
    file.writelines("\t".join(map(str, r)) + "\n" for r in rows)
for kind in "HEFLSPT":
    print(kind, f"{sum(r[0] == kind for r in rows):,}")
