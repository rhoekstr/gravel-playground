// Keeps the road map and answers questions about it, so the page never freezes.
import { floodMap, joinTiles, Model, SERVICES } from "./model.js";

const TILE = 0.25, MILE = 1 / 69;             // degrees
const NEAR = 12, WIDE = 60, FULL = 5000, MOST = 20000;  // miles, miles, KB, KB
let model, sizes, counties, names, loaded = "", normal = {};
const kept = new Map(), lines = new Map();

/** Fetch a file, trying again if the connection drops. */
async function patiently(path) {
  for (let left = 3; ; left--) {
    try {
      const reply = await fetch(path);
      if (reply.ok) return reply;
      throw new Error(`${path}: ${reply.status}`);
    } catch (error) {
      if (left === 1) throw error;
      await new Promise((done) => setTimeout(done, 400 * (4 - left)));
    }
  }
}

async function bytes(path, unzip = true) {
  const reply = await patiently(path);
  const body = unzip ? reply.body.pipeThrough(new DecompressionStream("gzip")) : reply.body;
  return new Uint8Array(await new Response(body).arrayBuffer());
}
const text = async (path) => new TextDecoder().decode(await bytes(path));

/** The tiles to load: everything the question needs, then outward until there is plenty. */
function choose({ pins = [], box }) {
  const all = [...pins.map((p) => [p.lon, p.lat, p.lon, p.lat]), ...(box ? [box] : [])];
  const west = Math.min(...all.map((b) => b[0])), south = Math.min(...all.map((b) => b[1]));
  const east = Math.max(...all.map((b) => b[2])), north = Math.max(...all.map((b) => b[3]));
  const squash = Math.cos((((south + north) / 2) * Math.PI) / 180), found = [];
  for (const [key, size] of Object.entries(sizes)) {
    const [x, y] = key.split("_").map((v) => v * TILE);
    const dx = Math.max(0, west - x - TILE, x - east) * squash, dy = Math.max(0, south - y - TILE, y - north);
    const away = Math.hypot(dx, dy) / MILE;
    if (away <= WIDE * 1.5) found.push({ key, size, away });
  }
  found.sort((p, q) => p.away - q.away);
  let sum = 0;
  const out = found.filter(({ size, away }) => {
    if (away > NEAR && (sum > FULL || (away > WIDE && sum > FULL / 4))) return false;
    sum += size;
    return true;
  });
  const needed = found.filter((t) => t.away <= NEAR);
  if (needed.reduce((n, t) => n + t.size, 0) > MOST) throw new Error("too far");
  return { keys: out.map((t) => t.key), needed: needed.map((t) => t.key) };
}

async function shapes(west, south, east, north) {
  const near = counties.filter(([, , , b]) => b[0] < east + 0.5 && b[2] > west - 0.5 && b[1] < north + 0.5 && b[3] > south - 0.5);
  const states = [...new Set(near.map(([id]) => id.slice(0, 2)))];
  await Promise.all(states.map(async (s) => { if (!lines.has(s)) lines.set(s, JSON.parse(await text(`data/us/county/${s}.gz`))); }));
  return near.map(([id, name, state]) => ({ id, name, state, rings: lines.get(id.slice(0, 2))[id] }));
}

const forMap = ({ a, b, kind, road, first, x, y, name, names, usable, tiles }) => ({ a, b, kind, road, first, x, y, name, names, usable, tiles });
const forPeople = () => ({
  people: model.people.map((p) => [p.lat, p.lon, p.count]),
  places: Object.fromEntries(SERVICES.map((k) => [k, model.places[k].map((p) => [p.name, p.lat, p.lon])])),
});

/** Seconds from everyone to what they need, on a normal day. Worked out once per map. */
function usual(key, work) {
  if (!(key in normal)) { const closed = model.closed.slice(); model.closed.fill(0); normal[key] = work(); model.closed.set(closed); }
  return normal[key];
}
const timesFor = (q) => (q.need === "destination" ? model.timesTo([q.target]) : model.serviceTimes(q.need));
const asTimes = (joined) => joined.map((ok) => (ok ? 0 : Infinity));

function group(q) {
  if (q.need === "community") return model.compare(usual("community", () => asTimes(model.community())), asTimes(model.community()), q.county);
  const key = q.need === "destination" ? `to ${q.target}` : q.need;
  return model.compare(usual(key, () => timesFor(q)), timesFor(q), q.county);
}
function single(q) {
  if (q.need === "community") return model.neighbors(q.place, q.where);
  return q.need === "destination" ? model.trip(q.place, q.target) : model.one(q.place, q.need);
}

const jobs = {
  async start() {
    const [wasm, index, list] = await Promise.all([bytes("gravel.wasm", false), text("data/us/tiles.gz"), text("data/us/counties.gz")]);
    model = await Model.start(wasm);
    sizes = JSON.parse(index); counties = JSON.parse(list);
    return { counties };
  },

  /** Load the roads around some pins or a county. Says `same` when they are already here. */
  async load(area) {
    const { keys, needed } = choose(area), have = new Set(loaded.split(" "));
    if (loaded && needed.length && needed.every((k) => have.has(k))) return { same: true };
    if (!needed.length) throw new Error("no roads");
    let done = 0;
    const queue = [...keys];
    await Promise.all(Array.from({ length: 12 }, async () => {  // a few at a time
      for (let key; (key = queue.shift());) {
        if (!kept.has(key)) kept.set(key, await bytes(`data/us/tile/${key}.gz`));
        postMessage({ progress: ++done / keys.length });
      }
    }));
    const tiles = keys.map((key) => ({ key, bytes: kept.get(key) }));
    for (const key of kept.keys()) { if (kept.size <= 250) break; if (!keys.includes(key)) kept.delete(key); }
    const found = joinTiles(tiles);
    model.use(found);
    normal = {}; loaded = keys.join(" ");
    const xs = keys.map((k) => k.split("_")[0] * TILE), ys = keys.map((k) => k.split("_")[1] * TILE);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs) + TILE, Math.max(...ys) + TILE];
    return { map: forMap(found.map), ...forPeople(), towns: found.towns, box, counties: await shapes(...box) };
  },

  /** Towns and ZIP codes that start with what someone typed. Nothing typed is sent anywhere. */
  async find({ words }) {
    names ??= (await text("data/us/search.gz")).split("\n").map((line) => {
      const [name, lat, lon] = line.split("\t");
      return { name: /^\d/.test(name) ? `ZIP code ${name}` : name, lat: Number(lat), lon: Number(lon), plain: simple(name), town: simple(name.split(",")[0]) };
    });
    // The whole name first, then names that start this way, then names with a word that does.
    const want = simple(words.replace(/^zip( code)? /i, "")), found = [[], [], []];
    for (const n of names) {
      const rank = n.town === want || n.plain === want ? 0 : n.plain.startsWith(want) ? 1 : n.plain.includes(` ${want}`) ? 2 : 3;
      if (rank < 3 && found[rank].length < 8) found[rank].push(n);
      if (found[0].length === 8) break;
    }
    // Leave room for longer names while someone may still be typing.
    return [...found[0].slice(0, 5), ...found[1], ...found[2], ...found[0].slice(5)].slice(0, 8).map(({ name, lat, lon }) => ({ name, lat, lon }));
  },

  ask({ scene, question: q }) {
    model.close(scene);
    const closed = model.closed.slice();
    if (q.county) return { closed, group: group(q) };
    const now = single(q);
    model.close();
    return { closed, before: single(q), now };
  },

  /** The same question over many random draws. */
  many({ scene, question: q, draws }) {
    const shares = [];
    let base = 0;
    for (let k = 0; k < draws; k++) {
      model.close({ ...scene, seed: 1000 + k });
      if (q.county) { const r = group(q); base = r.people; shares.push(r.cut); }
      else if (q.need === "community") { const r = single(q); base = r.people; shares.push(r.people - r.joined); }
      else shares.push(single(q)?.seconds ?? null);
      if (k % 5 === 4) postMessage({ progress: (k + 1) / draws });
    }
    return { shares, base };
  },

  async openFlood() {
    const [wasm, roads, zones, area] = await Promise.all([bytes("gravel.wasm", false), bytes("data/flood/roads.gz"),
      bytes("data/flood/zones.gz"), bytes("data/flood/area.json", false)]);
    const info = JSON.parse(new TextDecoder().decode(area)), map = floodMap(roads);
    const places = Object.fromEntries(SERVICES.map((k) => [k, info.services[k].places.map(([name, lat, lon, at]) => ({ name, lat, lon, at }))]));
    model = await Model.start(wasm);
    model.use({ map, places, people: info.people.map(([lat, lon, count, county, at]) => ({ lat, lon, count, county, at })) });
    const average = Object.fromEntries(SERVICES.map((k) => [k, info.services[k].average]));
    return { map: { ...forMap(map), chance: map.chance, luck: map.luck }, zones, ...forPeople(), average,
      towns: info.towns.map(([name, lat, lon]) => [name, lat, lon, 0]), box: info.box, counties: info.counties.map((c) => ({ ...c, name: `${c.name} County`, state: "NC" })) };
  },

  /** The flood in steps, from dry to `level`. Each step says who has lost what. */
  flood({ level, bridges, steps }) {
    const needs = [...SERVICES, "community"];
    for (let k = 0; k <= steps; k++) {
      model.close({ cause: "flood", bridges, level: (level * k) / steps });
      const step = {};
      for (const need of needs) { const r = group({ need }); step[need] = { people: r.people, cut: r.cut, near: r.within?.[30]?.[0], who: r.places.filter((p) => p.cut).map((p) => p.i), known: k ? undefined : r.places.map((p) => p.i) }; }
      postMessage({ progress: k / steps, step });
    }
  },
};

const simple = (words) => words.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\bsaint\b/g, "st").replace(/\bmount\b/g, "mt").replace(/\bfort\b/g, "ft").replace(/[^a-z0-9 ]+/g, " ").replace(/ +/g, " ").trim();

onmessage = async ({ data: { id, job, input } }) => {
  try {
    postMessage({ id, result: await jobs[job](input ?? {}) });
  } catch (error) {
    postMessage({ id, error: String(error?.message ?? error) });
  }
};
