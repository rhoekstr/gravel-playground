// The roads, people and order of numbers in some tiles, for check_tiles.py.
//   node describe.mjs TILE_FOLDER > area.json
import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { joinTiles } from "../site/model.js";

const folder = process.argv[2];
const files = readdirSync(folder).filter((f) => f.endsWith(".gz")).sort();
const { map: m, people } = joinTiles(files.map((f) => ({ key: f.slice(0, -3), bytes: new Uint8Array(gunzipSync(readFileSync(`${folder}/${f}`))) })));
const roads = Array.from({ length: m.roads }, () => null);
for (let i = 0; i < m.segments; i++) {
  const from = [m.x[m.first[i]], m.y[m.first[i]]], to = [m.x[m.first[i + 1] - 1], m.y[m.first[i + 1] - 1]];
  const r = (roads[m.road[i]] ??= { ends: [], seconds: 0 });
  r.ends.push(from, to); r.seconds += m.seconds[i];
}
// The two ends of a road are the points that only one of its segments touches.
const outer = ({ ends, seconds }) => {
  const seen = new Map();
  for (const p of ends) { const k = p.join(); seen.set(k, [...(seen.get(k) ?? []), p]); }
  const once = [...seen.values()].filter((v) => v.length % 2).map((v) => v[0]);
  return [...(once.length === 2 ? once : [ends[0], ends[0]]).flat(), seconds];
};
console.log(JSON.stringify({ tiles: m.tiles.map((t) => [t.key, t.roads]), roads: roads.map(outer), people: people.map((p) => [p.lat, p.lon, p.count, p.at !== null]) }));
