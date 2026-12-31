# Licenses for the parts that aren't ours

The code in this repository is under the [MIT license](LICENSE). These parts are not.

| Part | Where | License |
|---|---|---|
| Gravel 5.3.1, compiled | `site/gravel.wasm` | [Apache 2.0](licenses/Apache-2.0.txt). Source: [rhoekstr/gravel](https://github.com/rhoekstr/gravel/tree/v5.3.1), wrapped by `engine/engine.cpp` |
| Emscripten, LLVM and musl runtime code | inside `site/gravel.wasm` | [MIT and University of Illinois/NCSA](https://github.com/emscripten-core/emscripten/blob/main/LICENSE), [Apache 2.0 with LLVM exceptions](https://llvm.org/LICENSE.txt), [MIT](https://musl.libc.org/) |
| Roads and road names | `site/data/flood/roads.gz`, `tests/oahu`, and the national road map (`us.tar` in this repository's [releases](https://github.com/rhoekstr/gravel-playground/releases)) | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| Flood zones | `site/data/flood/zones.gz`, and each road's flood chance in `roads.gz` | FEMA National Flood Hazard Layer, a U.S. government work |
| Hospitals, fire stations, police stations and schools | `site/data/flood/area.json` and the national road map | U.S. Geological Survey, National Structures Dataset, public domain. Emergency rooms are the hospitals matched to one with an emergency department in Medicare's public files |
| People, county lines, town names and ZIP codes | `site/data/flood/area.json` and the national road map | U.S. Census Bureau, public domain |

## The road data

The road files are databases derived from OpenStreetMap, so they stay under the Open Database License. The national one was cut from [Geofabrik's](https://download.geofabrik.de/) U.S. download of December 30, 2026. You may use, change and share it if you credit OpenStreetMap contributors and keep the same license on anything you share that is built from them. The scripts that make them are in [`prepare/`](prepare), and [`site/model.js`](site/model.js) shows how to read them.

Two hospital records were corrected by hand from public news and the hospital's own site. The details are in Gravel's [`western_nc.py`](https://github.com/rhoekstr/gravel/blob/v5.3.1/examples/python/western_nc.py).

This product uses FEMA's data but is not endorsed by FEMA.
