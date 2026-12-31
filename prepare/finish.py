"""Compress the tiles, and write the county lines.

    python finish.py WORK_FOLDER TILE_FOLDER COUNTIES.zip OUT_FOLDER

COUNTIES is cb_2020_us_county_500k.zip from the Census Bureau. Set ``GZIP``
in the environment to a level below 9 for a quicker trial run.
"""
import gzip
import json
import os
import pickle
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import geopandas as gpd
import shapely

LEVEL = int(os.environ.get("GZIP", 9))
work, tiles, counties, out = (Path(p) for p in sys.argv[1:5])
POSTAL = dict(zip(
    "01 02 04 05 06 08 09 10 11 12 13 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 "
    "41 42 44 45 46 47 48 49 50 51 53 54 55 56".split(),
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK "
    "OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(), strict=True))


def shrink(path):
    data = gzip.compress(path.read_bytes(), LEVEL, mtime=0)
    (out / "tile" / f"{path.stem}.gz").write_bytes(data)
    return path.stem, len(data)


def write(name, text):
    (out / name).write_bytes(gzip.compress(text.encode(), 9, mtime=0))
    print(name, f"{(out / name).stat().st_size / 1e3:.0f} KB")


if __name__ == "__main__":
    for folder in ("tile", "county"):
        (out / folder).mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor(8) as pool:
        sizes = dict(pool.map(shrink, sorted(tiles.glob("*.bin")), chunksize=16))
    write("tiles.gz", json.dumps({k: -(-v // 1000) for k, v in sorted(sizes.items())}, separators=(",", ":")))
    print(f"{len(sizes):,} tiles, {sum(sizes.values()) / 1e6:.0f} MB, largest {max(sizes.values()) / 1e6:.1f} MB")

    lines = gpd.read_file(f"zip://{counties}").to_crs(4326)
    lines = lines[lines["STATEFP"].isin(POSTAL)].sort_values(["STUSPS", "NAME", "GEOID"])
    lines["geometry"] = shapely.simplify(lines.geometry.values, 0.001)
    listed = []
    for state, group in lines.groupby("STATEFP"):
        shapes = {}
        for c in group.itertuples():
            parts = sorted(getattr(c.geometry, "geoms", [c.geometry]), key=lambda p: -p.area)
            shapes[c.GEOID] = [[[round(x, 4), round(y, 4)] for x, y in p.exterior.coords] for p in parts]
        write(f"county/{state}.gz", json.dumps(shapes, separators=(",", ":")))
    people = pickle.loads((work / "people.pkl").read_bytes()).table  # from nation.py
    people = people[people["population"] > 0]
    homes = people.assign(county=people["id"].str[:5]).groupby("county").agg(
        west=("lon", "min"), south=("lat", "min"), east=("lon", "max"), north=("lat", "max"), people=("population", "sum"))
    for c in lines.itertuples():
        # Where people live. Some outlines run far out to sea, or to islands nobody lives on.
        box = [round(float(v) + d, 3) for v, d in zip(homes.loc[c.GEOID, ["west", "south", "east", "north"]], (-0.05, -0.05, 0.05, 0.05), strict=True)]
        listed.append([c.GEOID, c.NAMELSAD, c.STUSPS, box, int(homes.loc[c.GEOID, "people"])])
    write("counties.gz", json.dumps(listed, separators=(",", ":"), ensure_ascii=False))
    print(len(listed), "counties")
