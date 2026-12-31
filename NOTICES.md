# Licenses for the parts that aren't ours

The code in this repository is under the [MIT license](LICENSE). These parts are not.

| Part | Where | License |
|---|---|---|
| Gravel 5.3.1, compiled | `site/gravel.wasm` | [Apache 2.0](licenses/Apache-2.0.txt). Source: [rhoekstr/gravel](https://github.com/rhoekstr/gravel/tree/v5.3.1), wrapped by `engine/engine.cpp` |
| Emscripten, LLVM and musl runtime code | inside `site/gravel.wasm` | [MIT and University of Illinois/NCSA](https://github.com/emscripten-core/emscripten/blob/main/LICENSE), [Apache 2.0 with LLVM exceptions](https://llvm.org/LICENSE.txt), [MIT](https://musl.libc.org/) |
| Roads and road names | `site/data/roads.gz` | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| Flood zones | `site/data/zones.gz`, and each road's flood chance in `roads.gz` | FEMA National Flood Hazard Layer, a U.S. government work |
| Hospitals, fire stations and schools | `site/data/area.json` | U.S. Geological Survey, National Structures Dataset, public domain. Hospitals are limited to those with an emergency department in Medicare's public files |
| People, county lines and town names | `site/data/area.json` | U.S. Census Bureau, public domain |

## The road data

`site/data/roads.gz` is a database derived from OpenStreetMap, so it stays under the Open Database License. You may use, change and share it if you credit OpenStreetMap contributors and keep the same license on anything you share that is built from it. The scripts that make it are in [`prepare/`](prepare), and [`site/model.js`](site/model.js) shows how to read it.

Two hospital records were corrected by hand from public news and the hospital's own site. The details are in Gravel's [`western_nc.py`](https://github.com/rhoekstr/gravel/blob/v5.3.1/examples/python/western_nc.py).

This product uses FEMA's data but is not endorsed by FEMA.
