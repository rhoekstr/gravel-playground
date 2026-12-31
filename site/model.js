// The road map, what is closed on it, and the questions people ask. No page code here, so the same
// file runs in the page's worker and in the tests. Searches run in Gravel's own code (gravel.wasm).

const FLOODS = { open: 0, all: 1 };          // bridges stay open, or flood like any road
export const SERVICES = ["emergency", "hospital", "fire_station", "police", "school"];
const COMES_TO_YOU = { fire_station: true, police: true };  // these drive to people
const KINDS = { E: "emergency", H: "hospital", F: "fire_station", L: "police", S: "school" };

/** Opens a file made of a short description and several streams of numbers. */
function open(bytes) {
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size)));
  const part = {};
  let at = 4 + size;
  for (const [name, length] of head.streams) { part[name] = bytes.subarray(at, at + length); at += length; }
  const numbers = (name, count) => {
    const from = part[name], out = new Int32Array(count);
    for (let i = 0, p = 0; i < count; i++) {
      let value = 0, shift = 0, byte;
      do { byte = from[p++]; value |= (byte & 127) << shift; shift += 7; } while (byte & 128);
      out[i] = value;
    }
    return out;
  };
  const signed = (name, count) => {
    const out = numbers(name, count);
    for (let i = 0; i < count; i++) out[i] = (out[i] >>> 1) ^ -(out[i] & 1);
    return out;
  };
  const text = (name) => new TextDecoder().decode(part[name]);
  return { head, part, numbers, signed, text };
}

/** The roads in a file: the same layout for the flood map and for each tile. */
function decode(file) {
  const { head, part, numbers, signed, text } = file, { nodes, segments, roads, points } = head;
  const sums = (steps) => { for (let i = 1; i < steps.length; i++) steps[i] += steps[i - 1]; return steps; };
  const lat = sums(signed("lat", nodes)), lon = sums(signed("lon", nodes));
  const a = numbers("a", segments), b = numbers("b", segments);
  for (let i = 0, next = 0; i < segments; i++) {
    a[i] = next - a[i]; if (a[i] === next) next++;
    b[i] = next - b[i]; if (b[i] === next) next++;
  }
  const time = numbers("time", segments), seconds = new Float32Array(segments);
  for (let i = 0; i < segments; i++) seconds[i] = time[i] / 100;
  const flags = part.flags, road = new Int32Array(segments), perRoad = numbers("per_road", roads);
  for (let r = 0, i = 0; r < roads; r++) for (let k = 0; k < perRoad[r]; k++) road[i++] = r;
  const inner = numbers("inner", segments), first = new Int32Array(segments + 1);
  for (let i = 0; i < segments; i++) first[i + 1] = first[i] + inner[i] + 2;
  const dlat = signed("dlat", points), dlon = signed("dlon", points);
  const x = new Float32Array(first[segments]), y = new Float32Array(first[segments]);
  for (let i = 0, k = 0; i < segments; i++) {
    let la = lat[a[i]], lo = lon[a[i]], at = first[i];
    y[at] = la / 1e5; x[at++] = lo / 1e5;
    for (let j = 0; j < inner[i]; j++, k++) { la += dlat[k]; lo += dlon[k]; y[at] = la / 1e5; x[at++] = lo / 1e5; }
    y[at] = lat[b[i]] / 1e5; x[at] = lon[b[i]] / 1e5;
  }
  return {
    nodes, segments, roads, a, b, seconds, road, first, x, y, flags,
    kind: Uint8Array.from(flags, (f) => f & 3), oneway: Uint8Array.from(flags, (f) => f >> 7),
    name: numbers("name", roads), names: text("names").split("\n"),
  };
}

/** The detailed western North Carolina map, with each road's chance of flooding and its luck. */
export function floodMap(bytes) {
  const file = open(bytes), map = decode(file), { segments, roads, road, flags } = map, { levels } = file.head;
  map.chance = [new Float32Array(segments), new Float32Array(segments)];
  const risky = new Uint8Array(roads);
  for (let i = 0; i < segments; i++) {
    map.chance[0][i] = levels[(flags[i] >> 3) & 3];
    map.chance[1][i] = levels[(flags[i] >> 5) & 3];
    if (map.chance[1][i] > 0) risky[road[i]] = 1;
  }
  // Each road's luck in the flood. Roads outside every flood zone have none to store.
  map.luck = new Float64Array(roads).fill(1);
  const draws = file.part.draw;
  for (let r = 0, k = 0; r < roads; r++) if (risky[r]) { map.luck[r] = (draws[k] | (draws[k + 1] << 8)) / 65536; k += 2; }
  map.usable = new Uint8Array(segments).fill(1);
  return map;
}

/** One map out of several tiles, with the people, services and towns on it. */
export function joinTiles(tiles) {
  const parts = tiles.map(({ key, bytes }) => { const file = open(bytes); return { key, file, map: decode(file) }; });
  const total = (what) => parts.reduce((n, p) => n + p.map[what], 0);
  const nodesMost = total("nodes"), segments = total("segments"), roads = total("roads");
  const shape = parts.reduce((n, p) => n + p.map.x.length, 0);
  const out = {
    segments, roads, a: new Int32Array(segments), b: new Int32Array(segments), seconds: new Float32Array(segments),
    road: new Int32Array(segments), first: new Int32Array(segments + 1), x: new Float32Array(shape), y: new Float32Array(shape),
    kind: new Uint8Array(segments), oneway: new Uint8Array(segments), usable: new Uint8Array(segments),
    name: new Int32Array(roads), names: [], tiles: [],
  };
  const joints = new Map(), spell = new Map(), starts = new Map();
  let nodes = 0, s0 = 0, r0 = 0, p0 = 0;
  for (const { key, file, map: m } of parts) {
    // Junctions on the edge of a tile carry a number they share with the next tile.
    const { borders } = file.head, at = file.numbers("border", 2 * borders), mine = new Int32Array(m.nodes).fill(-1);
    for (let i = 0, node = 0, shared = 0; i < borders; i++) {
      node += at[2 * i];
      const step = at[2 * i + 1];
      shared += (step >>> 1) ^ -(step & 1);
      if (joints.has(shared)) mine[node] = joints.get(shared);
      else joints.set(shared, (mine[node] = nodes++));
    }
    for (let i = 0; i < m.nodes; i++) if (mine[i] < 0) mine[i] = nodes++;
    for (let i = 0; i < m.segments; i++) {
      const k = s0 + i;
      out.a[k] = mine[m.a[i]]; out.b[k] = mine[m.b[i]]; out.road[k] = r0 + m.road[i];
      out.first[k] = p0 + m.first[i]; out.usable[k] = (m.flags[i] >> 2) & 1;
    }
    out.seconds.set(m.seconds, s0); out.kind.set(m.kind, s0); out.oneway.set(m.oneway, s0);
    out.x.set(m.x, p0); out.y.set(m.y, p0);
    const words = m.names.map((n) => n.replaceAll(";", " / ")).map((n) => { if (!spell.has(n)) { spell.set(n, out.names.length); out.names.push(n); } return spell.get(n); });
    for (let r = 0; r < m.roads; r++) out.name[r0 + r] = words[m.name[r]];
    starts.set(key, s0);
    out.tiles.push({ key, road: r0, roads: m.roads });
    s0 += m.segments; r0 += m.roads; p0 += m.x.length;
  }
  out.first[segments] = p0;
  out.nodes = nodes;
  const people = [], towns = [], places = Object.fromEntries(SERVICES.map((k) => [k, []]));
  const beyond = Object.fromEntries(SERVICES.map((k) => [k, []]));  // places on roads that belong to a tile that isn't here
  for (const { key, file } of parts) {
    const [tx, ty] = key.split("_").map(Number);
    for (const line of file.text("places").split("\n")) {
      if (!line) continue;
      const [kind, dx, dy, segment, along, lon, lat, ...rest] = line.split("\t");
      const start = segment === "" ? undefined : starts.get(`${tx + Number(dx)}_${ty + Number(dy)}`);
      const s = start + Number(segment), node = along === "0" ? out.a[s] : along === "1" ? out.b[s] : -1;  // right at a junction
      const at = start === undefined ? null : [s, Number(along), node];
      const spot = { lat: Number(lat), lon: Number(lon), at };
      if (kind === "P") people.push({ ...spot, count: Number(rest[0]), county: rest[1] });
      else if (kind === "T") towns.push([rest[1], spot.lat, spot.lon, Number(rest[0])]);
      else if (at) places[KINDS[kind]].push({ ...spot, name: rest[0] });
      else if (segment !== "") beyond[KINDS[kind]].push(spot);
    }
  }
  return { map: out, people, places, beyond, towns: towns.sort((p, q) => q[3] - p[3]) };
}

export const TILE = 0.25;                      // degrees
const MILE = 1 / 69;                           // degrees
const FIRST = 4, NEAR = 12, WIDE = 60, FULL = 5000, MOST = 20000;  // miles, miles, miles, KB, KB
const FASTEST = 1609.344 / (110 / 3.6);        // seconds per mile at the top speed on the map

/**
 * The tiles to load, nearest first: everything the question needs, then outward until there is plenty.
 * `stages` says how many tiles make a map worth showing, and how many miles away the next one is.
 */
export function chooseTiles(sizes, { pins = [], box }) {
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
  const keys = found.filter(({ size, away }) => {
    if (away > NEAR && (sum > FULL || (away > WIDE && sum > FULL / 4))) return false;
    sum += size;
    return true;
  }).map((t) => t.key);
  const needed = found.filter((t) => t.away <= NEAR);
  if (needed.reduce((n, t) => n + t.size, 0) > MOST) throw new Error("too far");
  const counts = [FIRST, NEAR].map((reach) => found.filter((t) => t.away <= reach).length).filter((n) => n && n < keys.length);
  const stages = [...new Set([...counts, keys.length])].map((count) => ({ count, edge: found[count]?.away ?? WIDE * 1.5 }));
  return { keys, needed: needed.map((t) => t.key), stages };
}

/**
 * Whether roads that are still loading could change a drive time. They can't when just getting to
 * the edge of the map, at top speed in a straight line, takes longer than the trip.
 */
export function certain(trip, { need, where, far = 0 }, { edge, beyond }) {
  if (!trip || !("seconds" in trip)) return false;
  const least = (away) => (0.97 * away - far / 1609.344) * FASTEST;
  return trip.seconds < least(edge) && (beyond[need] ?? []).every((p) => trip.seconds < least(miles(p, where)));
}

/** A repeatable random number per road, for road failures that have nothing to do with a flood. */
export function lottery(count, seed) {
  const out = new Float64Array(count);
  let state = (Math.imul(seed, 0x9e3779b9) ^ 0x5bd1e995) >>> 0;
  for (let i = 0; i < count; i++) {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    out[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return out;
}

/** The same for every road on a map. Each tile has its own numbers, so a draw is the same however much map is loaded. */
export function drawRoads({ roads, tiles }, seed) {
  if (!tiles) return lottery(roads, seed);
  const out = new Float64Array(roads);
  for (const { key, road, roads: count } of tiles) {
    const [x, y] = key.split("_").map(Number);
    out.set(lottery(count, (seed + Math.imul(x, 73856093) + Math.imul(y, 19349663)) | 0), road);
  }
  return out;
}

const miles = (a, b) => {
  const rad = Math.PI / 180, x = (a.lon - b.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad), y = (a.lat - b.lat) * rad;
  return Math.hypot(x, y) * 3958.8;
};

/** Join everything that a loop of one-way links connects (Tarjan's algorithm, without recursion). */
function loops(links, join) {
  const out = new Map(), order = new Map(), low = new Map(), stack = [], waiting = new Set();
  for (const [p, q] of links) { if (!out.has(p)) out.set(p, []); if (!out.has(q)) out.set(q, []); out.get(p).push(q); }
  for (const start of out.keys()) {
    if (order.has(start)) continue;
    const path = [];
    const enter = (v) => { order.set(v, order.size); low.set(v, order.get(v)); stack.push(v); waiting.add(v); path.push([v, 0]); };
    enter(start);
    while (path.length) {
      const top = path[path.length - 1], [v, next] = top, ways = out.get(v);
      if (next < ways.length) {
        top[1]++;
        const w = ways[next];
        if (!order.has(w)) enter(w);
        else if (waiting.has(w)) low.set(v, Math.min(low.get(v), order.get(w)));
        continue;
      }
      path.pop();
      if (path.length) { const u = path[path.length - 1][0]; low.set(u, Math.min(low.get(u), low.get(v))); }
      if (low.get(v) !== order.get(v)) continue;
      for (let w = stack.pop(); ; w = stack.pop()) { waiting.delete(w); if (w === v) break; join(w, v); }
    }
  }
}

export class Model {
  static async start(wasmBytes) {
    const model = new Model(), nothing = () => 0;
    const { instance } = await WebAssembly.instantiate(wasmBytes, {
      env: { emscripten_notify_memory_growth: nothing },
      wasi_snapshot_preview1: { fd_close: nothing, fd_write: nothing, fd_seek: nothing },
    });
    model.c = instance.exports;
    model.c._initialize?.();
    return model;
  }

  /** Look at a map, with the people and the services on it. */
  use({ map, people, places }) {
    const c = this.c, m = (this.map = map);
    c.setup(m.nodes, m.segments);
    new Uint32Array(c.memory.buffer, c.from_ptr(), m.segments).set(m.a);
    new Uint32Array(c.memory.buffer, c.to_ptr(), m.segments).set(m.b);
    new Float32Array(c.memory.buffer, c.seconds_ptr(), m.segments).set(m.seconds);
    new Uint8Array(c.memory.buffer, c.oneway_ptr(), m.segments).set(m.oneway);
    c.ready();
    this.closed = new Uint8Array(m.segments);
    this.touch = null;
    Object.assign(this, { people, places });
    return this;
  }

  /**
   * Choose what closes. `cause` is "nothing", "flood" or "random"; `hand` lists roads closed by
   * hand on top of it. Raising `level` only ever closes more roads.
   */
  close({ cause = "nothing", level = 1, bridges = "open", share = 0, seed = 1, hand = [] } = {}) {
    const m = this.map, closed = this.closed.fill(0);
    if (cause === "flood") {
      const chance = m.chance[FLOODS[bridges]];
      for (let i = 0; i < m.segments; i++) if (m.luck[m.road[i]] < chance[i] * level) closed[i] = 1;
    } else if (cause === "random") {
      const luck = drawRoads(m, seed);
      for (let i = 0; i < m.segments; i++) if (luck[m.road[i]] < share) closed[i] = 1;
    }
    if (hand.length) {
      const by = new Set(hand);
      for (let i = 0; i < m.segments; i++) if (by.has(m.road[i])) closed[i] = 1;
    }
    return closed;
  }

  /** Travel times between every node and the nearest of these spots. */
  search(spots, away) {
    const m = this.map, c = this.c, node = [], spent = [], here = new Map();
    spots.forEach((spot, i) => {
      const [s, f, at] = spot, t = m.seconds[s], one = m.oneway[s];
      const add = (n, cost) => { node.push(n); spent.push(cost); };
      if (at >= 0) add(at, 0);
      else if (!this.closed[s]) {
        if (!one || !away) add(m.a[s], t * f);
        if (!one || away) add(m.b[s], t * (1 - f));
      }
      if (!here.has(s)) here.set(s, []);
      here.get(s).push(i);
    });
    const p = c.malloc(8 * node.length + 8), q = p + 4 * node.length;
    new Uint32Array(c.memory.buffer, p, node.length).set(node);
    new Float32Array(c.memory.buffer, q, node.length).set(spent);
    new Uint8Array(c.memory.buffer, c.closed_ptr(), m.segments).set(this.closed);
    c.search(p, q, node.length, away ? 1 : 0);
    c.free(p);
    return {
      spots, away, here,
      distance: new Float32Array(c.memory.buffer, c.distance_ptr(), m.nodes).slice(),
      previous: new Int32Array(c.memory.buffer, c.previous_ptr(), m.nodes).slice(),
    };
  }

  /** Seconds between one spot and the nearest start of a search, and which end it leaves by. */
  reach(found, spot) {
    const m = this.map, [s, f, at] = spot, t = m.seconds[s], one = m.oneway[s];
    if (at >= 0) return { seconds: found.distance[at], node: at };
    let best = { seconds: Infinity, node: -1 };
    if (this.closed[s]) {
      for (const i of found.here.get(s) ?? []) if (found.spots[i][1] === f) return { seconds: 0, node: -1, direct: i };
      return best;
    }
    const via = (node, seconds) => { if (seconds < best.seconds) best = { seconds, node }; };
    if (!one || found.away) via(m.a[s], found.distance[m.a[s]] + t * f);
    if (!one || !found.away) via(m.b[s], found.distance[m.b[s]] + t * (1 - f));
    for (const i of found.here.get(s) ?? []) {
      const g = found.spots[i][1], ahead = found.away ? f >= g : g >= f;
      if ((!one || ahead) && t * Math.abs(f - g) < best.seconds) best = { seconds: t * Math.abs(f - g), node: -1, direct: i };
    }
    return best;
  }

  /** Seconds between everyone and the nearest place that offers a service. */
  serviceTimes(service) { return this.timesTo(this.places[service].map((p) => p.at), Boolean(COMES_TO_YOU[service])); }

  timesTo(spots, away = false) {
    if (!spots.length) return this.people.map(() => Infinity);
    const found = this.search(spots, away);
    return this.people.map((p) => (p.at ? this.reach(found, p.at).seconds : Infinity));
  }

  /**
   * Who is in the biggest group of people still joined by open roads, both there and back.
   * The answer to "is this place still part of the community?".
   */
  community() {
    const m = this.map, up = new Int32Array(m.nodes), loose = [];
    for (let i = 0; i < m.nodes; i++) up[i] = i;
    const root = (v) => { while (up[v] !== v) v = up[v] = up[up[v]]; return v; };
    // Open two-way roads join both their ends.
    for (let i = 0; i < m.segments; i++) {
      if (this.closed[i]) continue;
      if (m.oneway[i]) loose.push(i);
      else { const p = root(m.a[i]), q = root(m.b[i]); if (p !== q) up[p] = q; }
    }
    // One-way roads join groups only where a loop of them leads back.
    loops(loose.map((i) => [root(m.a[i]), root(m.b[i])]).filter(([p, q]) => p !== q), (p, q) => { up[root(p)] = root(q); });
    const group = this.people.map(({ at }) => {
      if (!at) return -1;
      if (at[2] >= 0) return root(at[2]);
      const p = root(m.a[at[0]]);
      return this.closed[at[0]] || p !== root(m.b[at[0]]) ? -1 : p;
    });
    const count = new Map();
    this.people.forEach((p, i) => { if (group[i] >= 0) count.set(group[i], (count.get(group[i]) ?? 0) + p.count); });
    const main = [...count].reduce((best, g) => (g[1] > best[1] ? g : best), [-2, -1])[0];
    return group.map((g) => g === main);
  }

  /** People near a spot, and how many of them it can still drive to. */
  neighbors(spot, where) {
    const found = this.search([spot], true);
    for (const reach of [10, 25, 50]) {
      let people = 0, joined = 0;
      for (const p of this.people) {
        if (!p.at || miles(p, where) > reach) continue;
        people += p.count;
        if (Number.isFinite(this.reach(found, p.at).seconds)) joined += p.count;
      }
      if (people) return { miles: reach, people, joined };
    }
    return { miles: 50, people: 0, joined: 0 };
  }

  /** Before and after for a group of people: who is cut off, and how much longer it takes the rest. */
  compare(before, times, county) {
    const out = { people: 0, cut: 0, longer: 0, within: {}, places: [] }, limits = [15, 30, 60];
    for (const l of limits) out.within[l] = [0, 0];
    this.people.forEach((p, i) => {
      if ((county && p.county !== county) || !Number.isFinite(before[i])) return;
      out.people += p.count;
      const cut = !Number.isFinite(times[i]);
      if (cut) out.cut += p.count;
      else if (times[i] > before[i] + 60) out.longer += p.count;
      for (const l of limits) {
        if (before[i] <= l * 60) out.within[l][0] += p.count;
        if (times[i] <= l * 60) out.within[l][1] += p.count;
      }
      out.places.push({ i, cut });
    });
    return out;
  }

  /** A trip between two spots: seconds and the road pieces it uses, or null with no route. */
  trip(from, to) {
    const found = this.search([from], true), end = this.reach(found, to);
    if (!Number.isFinite(end.seconds)) return null;
    return { seconds: end.seconds, segments: this.path(found, to, end) };
  }

  /** One spot and the nearest place that offers a service. */
  one(spot, service) {
    const away = Boolean(COMES_TO_YOU[service]), places = this.places[service];
    if (!places.length) return null;
    const found = this.search(places.map((p) => p.at), away), end = this.reach(found, spot);
    if (!Number.isFinite(end.seconds)) return null;
    let which = end.direct ?? -1;
    if (which < 0) {
      let node = end.node;
      while (found.previous[node] >= 0) node = found.previous[node];
      let best = Infinity;
      places.forEach((p, i) => {
        const [s, f, at] = p.at, m = this.map, t = m.seconds[s];
        const cost = at === node ? 0 : at >= 0 || this.closed[s] ? Infinity
          : Math.min(m.a[s] === node && (!m.oneway[s] || !away) ? t * f : Infinity,
                     m.b[s] === node && (!m.oneway[s] || away) ? t * (1 - f) : Infinity);
        if (cost < best) { best = cost; which = i; }
      });
    }
    return { seconds: end.seconds, place: which, segments: this.path(found, spot, end, places[which].at) };
  }

  path(found, spot, end, start = found.spots[0]) {
    const out = [spot[0]], m = this.map;
    for (let node = end.node; node >= 0 && found.previous[node] >= 0; node = found.previous[node]) {
      const next = found.previous[node];
      let best = -1;
      for (const s of this.at(node)) {
        const joins = (m.a[s] === node && m.b[s] === next) || (m.b[s] === node && m.a[s] === next);
        const legal = !m.oneway[s] || (found.away ? m.b[s] === node : m.a[s] === node);
        if (joins && legal && !this.closed[s] && (best < 0 || m.seconds[s] < m.seconds[best])) best = s;
      }
      if (best >= 0) out.push(best);
    }
    out.push(start[0]);
    return out;
  }

  /** The segments that meet at a node. */
  at(node) {
    const m = this.map;
    if (!this.touch) {
      const start = new Uint32Array(m.nodes + 1), list = new Uint32Array(2 * m.segments);
      for (let i = 0; i < m.segments; i++) { start[m.a[i] + 1]++; start[m.b[i] + 1]++; }
      for (let i = 0; i < m.nodes; i++) start[i + 1] += start[i];
      const next = start.slice();
      for (let i = 0; i < m.segments; i++) { list[next[m.a[i]]++] = i; list[next[m.b[i]]++] = i; }
      this.touch = { start, list };
    }
    return this.touch.list.subarray(this.touch.start[node], this.touch.start[node + 1]);
  }
}
