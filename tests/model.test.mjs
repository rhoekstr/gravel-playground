// The page's answers against Gravel's own, worked out on the full road map by prepare/check.py.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { floodMap, Model, SERVICES } from "../site/model.js";

const file = (path) => readFileSync(new URL(path, import.meta.url));
const area = JSON.parse(file("../site/data/flood/area.json"));
const started = performance.now();
const model = (await Model.start(file("../site/gravel.wasm"))).use({
  map: floodMap(new Uint8Array(gunzipSync(file("../site/data/flood/roads.gz")))),
  people: area.people.map(([lat, lon, count, county, at]) => ({ lat, lon, count, county, at })),
  places: Object.fromEntries(SERVICES.map((k) => [k, area.services[k].places.map(([name, lat, lon, at]) => ({ name, lat, lon, at }))])),
});
console.log(`# loaded in ${Math.round(performance.now() - started)} ms`);
const truth = readdirSync(new URL(".", import.meta.url)).filter((f) => /^answers-.*json$/.test(f))
  .flatMap((f) => JSON.parse(file(f)).scenes);
assert.equal(truth.length, 8);

for (const { scene, minutes, nearest, joined, trips } of truth) {
  test(JSON.stringify({ ...scene, hand: scene.hand?.length }), () => {
    model.close(scene);
    let worst = 0, compared = 0;
    for (const service of SERVICES) {
      const t = performance.now(), mine = model.serviceTimes(service);
      console.log(`# ${service} ${Math.round(performance.now() - t)} ms`);
      minutes[service].forEach((want, i) => {
        const got = Number.isFinite(mine[i]) ? mine[i] / 60 : null;
        assert.equal(got === null, want === null, `${service} place ${i}: page ${got}, Gravel ${want}`);
        if (want !== null) { worst = Math.max(worst, Math.abs(got - want)); compared++; }
      });
    }
    for (const [a, b, want] of trips) {
      const got = model.trip([0, 0, a], [0, 0, b]);
      assert.equal(got === null, want === null, `trip ${a} to ${b}: page ${got?.seconds}, Gravel ${want}`);
      if (want !== null) { worst = Math.max(worst, Math.abs(got.seconds - want) / 60); compared++; }
    }
    for (const service of SERVICES) for (let i = 0; i < model.people.length; i += 5) {
      const { at } = model.people[i], want = minutes[service][i];
      if (!at || want === null) continue;
      const got = model.one(at, service);
      assert.ok(Math.abs(got.seconds / 60 - want) < 1 / 60);
      assert.equal(model.places[service][got.place].name, nearest[service][i], `nearest ${service} to place ${i}`);
      compared++;
    }
    assert.deepEqual(model.community(), joined, "the community");
    console.log(`# ${compared} times, largest difference ${(worst * 60).toFixed(2)} seconds`);
    assert.ok(worst < 1 / 60, `off by ${worst} minutes`);
  });
}
