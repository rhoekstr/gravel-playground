# Contributing

Thanks for helping. Small fixes can go straight to a pull request. For anything bigger, please [open an issue](https://github.com/rhoekstr/gravel-playground/issues) first.

Problems with the library itself belong in [Gravel's repository](https://github.com/rhoekstr/gravel/issues). If a road or its name is wrong on the map, [fix it in OpenStreetMap](https://www.openstreetmap.org/fixthemap).

## What fits

- Fixes, clearer wording, and improvements to accessibility, speed or phone layout.
- New areas, once the page can hold more than one. Open an issue first.

## What doesn't

- Tracking, accounts, or anything that needs a server.
- Loading anything from another site, map tiles and fonts included. It would show that site who is looking and where.
- An address search. Typing an address would send it to someone.
- Wording that tells people they are safe, or that treats a simulated flood as a forecast.

## Set up

You need Python 3 and Node 22 or later. `npm start` serves the page at http://localhost:8765, and `npm test` runs the tests. There are no packages to install.

## How it's built

| File | What it does |
|---|---|
| `site/index.html`, `site/page.css` | The page |
| `site/page.js` | The controls, the answer in words, and the table |
| `site/map.js` | Drawing, and finding the road under a tap |
| `site/worker.js` | Keeps the map off the main thread |
| `site/model.js` | Reads the map file, closes roads and answers the questions. It has no page code, so the tests use it too |
| `engine/` | The wrapper around Gravel's search, and how to compile it |
| `prepare/` | How the data files are made |
| `tests/` | The page's answers against Gravel's |

Three rules keep the page honest:

- **The answers come from Gravel.** If you change `model.js` or `engine.cpp`, `npm test` must still match Gravel's answers.
- **Every answer is in words and in the table,** not only on the map, and color is never the only sign of anything.
- **Raising the flood only closes more roads.** Each road keeps one random number for the whole flood.

## Being a good guest to the data sources

- **OpenStreetMap:** keep "© OpenStreetMap contributors" visible on the map, linked to their copyright page. The road file is built from their data, so it stays under the Open Database License, and so does any version you share.
- **FEMA, the U.S. Geological Survey and the Census Bureau:** the page never contacts them. The prepared files are in the repository, so use those unless you are rebuilding the data, and download each source once.
- **Anything new** needs its source and license in [NOTICES.md](NOTICES.md).

## Rebuilding the search

Install [Emscripten](https://emscripten.org/docs/getting_started/downloads.html), check out Gravel at the version in the page's footer, then:

```sh
engine/build.sh /path/to/gravel
```

Changes to the search itself belong in Gravel, which has [its own guide](https://github.com/rhoekstr/gravel/blob/main/CONTRIBUTING.md).

## Rebuilding the data

You need Gravel with its `viz` extra, `shapely`, about 7 GB of memory, and the road file described at the top of Gravel's [`western_nc.py`](https://github.com/rhoekstr/gravel/blob/v5.3.1/examples/python/western_nc.py). Put Gravel's `examples/python` folder on `PYTHONPATH`. Each script says how to run it. The order is `places.py`, `lines.py`, `roads.py`, `answers.py` (once for each kind of bridge), `choose.py`, `pack.py`, `zones.py`, then `check.py`, which writes the answers the tests use.

## Pull requests

Keep each pull request to one change. Before you open it, run `npm test` and look at the page in a real browser at phone width and at full width, with no errors in the console.

Contributions are released under the project's [MIT license](LICENSE).
