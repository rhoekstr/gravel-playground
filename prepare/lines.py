"""County lines and town names from the Census Bureau, for the map and the place list."""
import json
import sys
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

BASE = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/"
COUNTIES = ["37039", "37043", "37075", "37087", "37099", "37113", "37173", "37175"]


def ask(layer, **query):
    query = dict(where="1=1", outFields="*", outSR=4326, f="geojson", **query)
    with urlopen(f"{BASE}{layer}/query?{urlencode(query)}", timeout=60) as reply:
        found = json.load(reply)
    if "features" not in found:
        raise RuntimeError(found)
    return found["features"]


work = Path(sys.argv[1])
query = dict(where="GEOID IN (" + ",".join(f"'{c}'" for c in COUNTIES) + ")")
with urlopen(f"{BASE}State_County/MapServer/1/query?" + urlencode(
        dict(query, outFields="GEOID,BASENAME", outSR=4326, geometryPrecision=5, f="geojson")), timeout=60) as r:
    counties = json.load(r)["features"]
box = dict(geometry="-84.4,34.85,-82.45,35.85", geometryType="esriGeometryEnvelope", inSR=4326,
           spatialRel="esriSpatialRelIntersects", returnGeometry="false")
towns = [f["properties"] for layer in (4, 5)
         for f in ask(f"Places_CouSub_ConCity_SubMCD/MapServer/{layer}", **box)]
json.dump(dict(counties=counties, towns=towns), open(work / "lines.json", "w"))
print([(c["properties"]["GEOID"], c["properties"]["BASENAME"]) for c in counties])
print(len(towns), "towns;", towns[0])
