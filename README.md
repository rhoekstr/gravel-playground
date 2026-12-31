# Gravel playground

Close roads in western North Carolina and see who gets cut off from a hospital, a fire station or a school.

**Open it: https://gravel.awrylabs.com**

By [awryLabs](https://awrylabs.com/). It shows off [Gravel](https://github.com/rhoekstr/gravel), a free Python and C++ library that works on any road map.

[![The playground: a map with closed roads in orange, and the answer that 47% of people can't reach a hospital emergency room in one simulated flood](site/share.jpg)](https://gravel.awrylabs.com)

## What you can do

Choose what closes: a flood, a random share of the roads, or roads you tap. Then ask one of four questions about the same closures.

- **Everyone here:** how many people can't reach a hospital emergency room, a fire station or a school, and how much longer it takes the rest.
- **One place:** whether a spot you pick can still get there, and by which route.
- **A trip:** how much longer it takes to drive between two spots.
- **A county:** how many people can't leave it by road.

It runs in your browser. There are no accounts and no trackers, and nothing you pick leaves your device.

## Where the numbers come from

It's a simulation for exploring what could happen. In an emergency, follow local officials.

- **Closures:** the full flood puts every mapped flood zone under water at once. It closes 90% of roads in most 100-year zones, 85% in a few, and 25% in 500-year zones. We chose those chances.
- **Drive times:** average speed for each type of road.
- **People:** 2020 Census counts, grouped at points of about 1,200 people each.
- **Places:** hospitals, fire stations and schools listed by the U.S. Geological Survey, with Medicare's records showing which hospitals have an emergency department.

## Do this with your own roads

The playground covers one area. The library works on any road map:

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
- The map covers 2.5 million road pieces in a 3.9 MB file. The scripts in [`prepare/`](prepare) join pieces into longer stretches without changing any travel time or closure.
- `npm test` compares the page's answers with Gravel's own, worked out on the full map: thousands of travel times, who is cut off, which place is nearest, and who can leave each county.

## Run it

You need Python 3, and Node 22 or later for the tests. There is nothing to install.

```sh
npm start    # then open http://localhost:8765
npm test
```

## Link to a view

The address keeps your choices, such as `#cause=flood&level=50&bridges=open&ask=everyone&service=school`. It never includes a place you picked or a road you closed.

## License

The code is [MIT](LICENSE). The compiled Gravel code, the road map and the other data have their own licenses, listed in [NOTICES.md](NOTICES.md).

To change something, see [CONTRIBUTING.md](CONTRIBUTING.md).
