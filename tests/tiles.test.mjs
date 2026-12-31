// The national tiles against Gravel's own answers on the same roads, worked out by prepare/check_tiles.py.
// Oahu is here because an island has no edge: every road that matters is in the test.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { drawRoads, joinTiles, Model, SERVICES } from "../site/model.js";

const folder = process.env.TILES ?? new URL("oahu", import.meta.url).pathname;
const near = Number(process.env.NEAR ?? Infinity);  // minutes; for areas whose roads go on past the edge
const tiles = readdirSync(folder).filter((f) => f.endsWith(".gz")).sort()
  .map((f) => ({ key: f.slice(0, -3), bytes: new Uint8Array(gunzipSync(readFileSync(`${folder}/${f}`))) }));
const model = (await Model.start(readFileSync(new URL("../site/gravel.wasm", import.meta.url)))).use(joinTiles(tiles));
const { people, open, scenes } = JSON.parse(readFileSync(`${folder}.json`));

for (const { share, seed, minutes } of scenes) {
  test(`${100 * share}% of roads closed at random`, () => {
    const luck = drawRoads(model.map, seed);
    for (const r of open) luck[r] = 1;  // roads the check couldn't tell apart from a twin
    model.close();
    for (let i = 0; i < model.map.segments; i++) if (luck[model.map.road[i]] < share) model.closed[i] = 1;
    let compared = 0, worst = 0, off = 0;
    for (const service of SERVICES) {
      const mine = model.serviceTimes(service);
      minutes[service].forEach((want, k) => {
        const got = Number.isFinite(mine[people[k]]) ? mine[people[k]] / 60 : null;
        if (near < Infinity && !(want < near && got < near)) return;
        compared++;
        if ((got === null) !== (want === null) || Math.abs(got - want) > 1 / 60) {
          if (off++ < 5) console.log(`# ${service} person ${people[k]}: page ${got}, Gravel ${want}`);
        } else worst = Math.max(worst, Math.abs(got - want));
      });
    }
    console.log(`# ${compared} times compared, ${off} differ, the rest within ${(60 * worst).toFixed(2)} seconds`);
    assert.equal(off, 0);
  });
}
