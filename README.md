# Gravel playground

Pick any place or county in the U.S., close some roads, and see who can still reach an emergency room, a fire station or a school.

**Open it: https://gravel.awrylabs.com**

By [awryLabs](https://awrylabs.com/). It shows off [Gravel](https://github.com/rhoekstr/gravel), a free Python and C++ library that works on any road map.

[![The playground: a flood in western North Carolina, with closed roads in orange and bars showing how many people are cut off from each service](site/share.jpg)](https://gravel.awrylabs.com)

## What you can do

- **Specific place:** search for a town or ZIP code, drag the pin to the exact spot, and see whether it can still get where it needs to go, how long that takes, and by which route.
- **County:** see how many people are cut off, and how much longer the drive is for the rest.
- **Flood:** watch water rise across western North Carolina while bars show who loses each service.

For a place or a county, choose what people need to reach: an emergency room, any hospital, a fire station, police, a school, the rest of the community, or a destination you pick. Then close a random share of the roads, close them yourself, or both.

It runs in your browser, with no accounts and no trackers. The page downloads the road map for the area you choose, and your exact pin stays on your device.

## Where the numbers come from

It's a simulation for exploring what could happen. In an emergency, follow local officials.

- **Closures:** in a random draw, every road between two junctions has the same chance. The full flood puts every mapped flood zone under water at once. It closes 90% of roads in most 100-year zones, 85% in a few, and 25% in 500-year zones. We chose those chances.
- **Drive times:** average speed for each type of road.
- **People:** 2020 Census counts, grouped at points of about 1,400 people each.
- **Places:** hospitals, fire stations, police stations and schools listed by the U.S. Geological Survey. Emergency rooms are the hospitals we could match to one with an emergency department in Medicare's records.
- **The community:** the largest group of people still joined by open roads.

## Do this with your own roads

The library works on any road map, floods included:

```sh
pip install "gravel-fragility[datasets]"
```

(`gravel` on PyPI is a different package.) Cut a small area out of a [Geofabrik download](https://download.geofabrik.de/), then:

```python
from gravel import services
from gravel.datasets import osm
from gravel.services import us

area = (-83.30, 35.30, -83.10, 35.45)   # west, south, east, north
roads = osm.load("my_area.osm.pbf")
places = us.facilities(area, services="hospital")
people = us.population(area)
chance = [0.02] * roads.edge_count      # every road at the same risk
result = services.access(roads, places, people, edge_probabilities=chance, runs=100)
print(result.summary())
```

The page shows a version of this for whatever you choose there, floods included. [Gravel's guide](https://rhoekstr.github.io/gravel/ACCESS_GUIDE.html) explains the rest.

## How it works

- The road search is Gravel's own C++ code, compiled to a 26 KB WebAssembly file by [`engine/build.sh`](engine/build.sh).
- The national road map is cut into 14,296 squares about 15 miles wide. The page loads the ones near your pin or county, usually about 5 MB, and joins them.
- The scripts in [`prepare/`](prepare) join small pieces of road into longer stretches without changing any travel time or closure.
- `npm test` compares the page's answers with Gravel's own on the same roads: thousands of travel times, who is cut off, and which place is nearest.

## Run it

You need Python 3, and Node 22 or later for the tests. There is nothing to install.

```sh
npm run data   # the national road map, about 450 MB, once
npm start      # then open http://localhost:8765
npm test
```

The flood and the tests work without `npm run data`.

## Link to a view

The address keeps your choices, such as `#tab=county&need=school&share=5&seed=1&county=37099`. It never includes a pin, a destination or a road you closed.

## License

The code is [MIT](LICENSE). The compiled Gravel code, the road map and the other data have their own licenses, listed in [NOTICES.md](NOTICES.md).

To change something, see [CONTRIBUTING.md](CONTRIBUTING.md).
