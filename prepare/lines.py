"""County lines from the Census Bureau."""
import json
import sys
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

BASE = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/"
COUNTIES = ["37039", "37043", "37075", "37087", "37099", "37113", "37173", "37175"]


work = Path(sys.argv[1])
query = dict(where="GEOID IN (" + ",".join(f"'{c}'" for c in COUNTIES) + ")")
with urlopen(f"{BASE}State_County/MapServer/1/query?" + urlencode(
        dict(query, outFields="GEOID,BASENAME", outSR=4326, geometryPrecision=5, f="geojson")), timeout=60) as r:
    counties = json.load(r)["features"]
json.dump(dict(counties=counties), open(work / "lines.json", "w"))
print([(c["properties"]["GEOID"], c["properties"]["BASENAME"]) for c in counties])
