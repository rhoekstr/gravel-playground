"""FEMA's flood zones as light shapes for the map: site/data/zones.gz. Closures don't use these.

    python zones.py FLOOD_FOLDER SITE_DATA_FOLDER
"""
import gzip
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import geopandas as gpd
import numpy as np
import shapely


def tile(path):
    west, south = map(float, path.stem.split("_"))
    zones = gpd.read_parquet(path)
    if not len(zones):
        return [[], []]
    likely = zones["FLD_ZONE"].astype(str).str.upper().str.startswith(("A", "V")).to_numpy()
    out = []
    for mine in (likely, ~likely):
        shapes = shapely.make_valid(zones.geometry.to_numpy()[mine])
        whole = shapely.union_all(shapely.simplify(shapes, 5e-5), grid_size=1e-5) if len(shapes) else None
        if whole is None or whole.is_empty:
            out.append([])
            continue
        whole = shapely.clip_by_rect(whole, west, south, west + 0.1, south + 0.1)
        whole = shapely.simplify(whole, 2.5e-4)
        keep = [p for p in shapely.get_parts(shapely.get_parts(whole)) if p.geom_type == "Polygon" and p.area > 2e-7]
        out.append([np.round(shapely.get_coordinates(r) * 1e4).astype(int)
                    for p in keep for r in (p.exterior, *p.interiors) if shapely.Polygon(r).area > 2e-7])
    return out


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).parent))
    files = sorted(Path(sys.argv[1]).glob("*.parquet"))
    with ProcessPoolExecutor(3) as pool:
        tiles = list(pool.map(tile, files))
    groups = [[r for t in tiles for r in t[k]] for k in (0, 1)]
    counts = [len(r) for g in groups for r in g]
    points = np.concatenate([np.concatenate([r[:1] - last, np.diff(r, axis=0)]) for r, last in zip(
        [r for g in groups for r in g],
        [np.zeros((1, 2), int)] + [r[-1:] for g in groups for r in g][:-1])])
    big = points.astype("<i4").tobytes()
    text = json.dumps(dict(rings=[len(g) for g in groups], counts=counts), separators=(",", ":")).encode()
    # Bytes of the same weight sit together, which packs much smaller.
    planes = np.frombuffer(big, np.uint8).reshape(-1, 4).T.tobytes()
    blob = len(text).to_bytes(4, "little") + text + planes
    target = Path(sys.argv[2]) / "zones.gz"
    target.write_bytes(gzip.compress(blob, 9, mtime=0))
    print(len(counts), "rings", len(points), "points", target.stat().st_size / 1e6, "MB")
