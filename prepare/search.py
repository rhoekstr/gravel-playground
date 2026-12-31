"""Write the list behind the search box: towns, the biggest first, then ZIP codes.

    python search.py WORK_FOLDER TOWNSHIPS.zip ZIP_CODES.zip OUT_FOLDER

TOWNSHIPS is 2020_Gaz_cousubs_national.zip and ZIP_CODES is 2020_Gaz_zcta_national.zip, both from the
Census Bureau. The Census doesn't count New York's boroughs or many northern towns as places, so
those come from the first file.
"""
import gzip
import pickle
import re
import sys
import zipfile
from collections import Counter
from pathlib import Path

from finish import POSTAL

BOROUGHS = ["Brooklyn", "Queens", "Manhattan", "Bronx", "Staten Island"]
WITH_TOWNS = {"CT", "MA", "ME", "MI", "MN", "NH", "NJ", "NY", "PA", "RI", "VT", "WI"}
KNOWN_AS = {
    "Athens-Clarke County": "Athens", "Augusta-Richmond County": "Augusta", "Boise City, ID": "Boise, ID",
    "Butte-Silver Bow": "Butte", "Lexington-Fayette": "Lexington", "Louisville/Jefferson County": "Louisville",
    "Nashville-Davidson": "Nashville", "San Buenaventura (Ventura)": "Ventura", "Urban Honolulu": "Honolulu",
}


def plain(name):
    """The name people use for a town, without the Census Bureau's legal wording."""
    name = re.sub(r"( city| (metropolitan|metro|consolidated|unified) government)? \(balance\)", "", name)
    for legal, usual in KNOWN_AS.items():
        name = name.replace(legal, usual) if name.startswith(legal) else name
    return name


def lines(path):
    with zipfile.ZipFile(path) as file:
        return [line.split("\t") for line in file.read(file.namelist()[0]).decode().splitlines()[1:]]


if __name__ == "__main__":
    work, townships, zips, out = (Path(p) for p in sys.argv[1:])
    towns = sorted((t for t in pickle.loads((work / "towns.pkl").read_bytes()) if t["STATE"] in POSTAL),
                   key=lambda t: (-int(t["POP100"] or 0), t["GEOID"]))
    rows = {}
    for t in towns:
        rows.setdefault(plain(f"{t['BASENAME']}, {POSTAL[t['STATE']]}"), (t["INTPTLAT"], t["INTPTLON"]))
    extra, boroughs = [], {}
    for cells in lines(townships):
        state, name, spot = cells[0], cells[3], (cells[-2], cells[-1])
        if state == "NY" and name.endswith(" borough"):
            boroughs[name.removesuffix(" borough")] = spot
        elif state in WITH_TOWNS and (found := re.fullmatch(r"(.+?) (Town city|town|charter township|township)", name)):
            extra.append((f"{found[1]}, {state}", spot))
    times = Counter(name for name, _ in extra)
    rows |= {name: spot for name, spot in extra if times[name] == 1 and name not in rows}
    rows = {f"{b}, NY": boroughs[b] for b in BOROUGHS} | rows
    count = len(rows)
    for cells in lines(zips):
        # Puerto Rico, the Virgin Islands and Guam are not on the map.
        if cells[0][:3] not in ("006", "007", "008", "009", "969"):
            rows[cells[0]] = (cells[5], cells[6])
    text = "\n".join(f"{name}\t{float(lat):.4f}\t{float(lon):.4f}" for name, (lat, lon) in rows.items())
    (out / "search.gz").write_bytes(gzip.compress(text.encode(), 9, mtime=0))
    print(f"{count:,} towns, {len(rows) - count:,} ZIP codes, {(out / 'search.gz').stat().st_size // 1000} KB")
