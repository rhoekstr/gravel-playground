// The road map, what is closed on it, and the questions people ask. No page code here, so the same
// file runs in the page's worker and in the tests. Searches run in Gravel's own code (gravel.wasm).

const FLOODS = { open: 0, all: 1 };          // bridges stay open, or flood like any road
export const SERVICES = ["hospital", "fire_station", "school"];
const COMES_TO_YOU = { fire_station: true };  // a fire engine drives to people

function decode(bytes) {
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
  const sums = (steps) => { for (let i = 1; i < steps.length; i++) steps[i] += steps[i - 1]; return steps; };

  const { nodes, segments, roads, points } = head;
  const lat = sums(signed("lat", nodes)), lon = sums(signed("lon", nodes));
  const a = numbers("a", segments), b = numbers("b", segments);
  for (let i = 0, next = 0; i < segments; i++) {
    a[i] = next - a[i]; if (a[i] === next) next++;
    b[i] = next - b[i]; if (b[i] === next) next++;
  }
  const time = numbers("time", segments), seconds = new Float32Array(segments);
  for (let i = 0; i < segments; i++) seconds[i] = time[i] / 100;
  const flags = part.flags, kind = new Uint8Array(segments), oneway = new Uint8Array(segments);
  const chance = [new Float32Array(segments), new Float32Array(segments)];
  for (let i = 0; i < segments; i++) {
    kind[i] = flags[i] & 3;
    oneway[i] = flags[i] >> 7;
    chance[0][i] = head.levels[(flags[i] >> 3) & 3];
    chance[1][i] = head.levels[(flags[i] >> 5) & 3];
  }
  const road = new Int32Array(segments), perRoad = numbers("per_road", roads);
  for (let r = 0, i = 0; r < roads; r++) for (let k = 0; k < perRoad[r]; k++) road[i++] = r;
  // Each road's luck in the flood. Roads outside every flood zone have none to store.
  const luck = new Float64Array(roads).fill(1), draws = part.draw;
  for (let r = 0, i = 0, k = 0; r < roads; r++) {
    let risky = false;
    for (let j = 0; j < perRoad[r]; j++, i++) risky ||= chance[1][i] > 0;
    if (risky) { luck[r] = (draws[k] | (draws[k + 1] << 8)) / 65536; k += 2; }
  }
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
    nodes, segments, roads, a, b, seconds, kind, oneway, chance, road, luck, first, x, y,
    lat: Float64Array.from(lat, (v) => v / 1e5), lon: Float64Array.from(lon, (v) => v / 1e5),
    county: part.county, bridge: Uint8Array.from(flags, (f) => (f >> 2) & 1),
    name: numbers("name", roads), names: new TextDecoder().decode(part.names).split("\n"),
  };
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

export class Model {
  static async load(roadBytes, wasmBytes, area) {
    const model = new Model();
    model.map = decode(roadBytes);
    model.area = area;
    const nothing = () => 0;
    const { instance } = await WebAssembly.instantiate(wasmBytes, {
      env: { emscripten_notify_memory_growth: nothing },
      wasi_snapshot_preview1: { fd_close: nothing, fd_write: nothing, fd_seek: nothing },
    });
    const c = (model.c = instance.exports), m = model.map;
    c._initialize?.();
    c.setup(m.nodes, m.segments);
    new Uint32Array(c.memory.buffer, c.from_ptr(), m.segments).set(m.a);
    new Uint32Array(c.memory.buffer, c.to_ptr(), m.segments).set(m.b);
    new Float32Array(c.memory.buffer, c.seconds_ptr(), m.segments).set(m.seconds);
    new Uint8Array(c.memory.buffer, c.oneway_ptr(), m.segments).set(m.oneway);
    c.ready();
    model.closed = new Uint8Array(m.segments);
    model.people = area.people.map(([lat, lon, count, county, at, sim]) => ({ lat, lon, count, county, at, sim }));
    model.places = {};
    for (const key of SERVICES) {
      model.places[key] = area.services[key].places.map(([name, lat, lon, at]) => ({ name, lat, lon, at }));
    }
    model.normal = {};
    for (const key of SERVICES) model.normal[key] = model.serviceTimes(key);
    return model;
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
      const luck = lottery(m.roads, seed);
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

  serviceTimes(service) {
    const found = this.search(this.places[service].map((p) => p.at), Boolean(COMES_TO_YOU[service]));
    return this.people.map((p) => (p.at ? this.reach(found, p.at).seconds : Infinity));
  }

  /** Everyone in the area: who can still reach a service, and how much longer it takes. */
  everyone(service, times = this.serviceTimes(service)) {
    const before = this.normal[service], out = { service, people: 0, cut: 0, longer: 0, within: {}, places: [] };
    const limits = [15, 30, 60];
    for (const l of limits) out.within[l] = [0, 0];
    this.people.forEach((p, i) => {
      if (!Number.isFinite(before[i])) return;
      out.people += p.count;
      const cut = !Number.isFinite(times[i]);
      if (cut) out.cut += p.count;
      else if (times[i] > before[i] + 60) out.longer += p.count;
      for (const l of limits) {
        if (before[i] <= l * 60) out.within[l][0] += p.count;
        if (times[i] <= l * 60) out.within[l][1] += p.count;
      }
      out.places.push({ i, before: before[i], after: times[i], cut });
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

  /** A county: roads across its line that are still open, and people who can't get out of it. */
  countyOut(number) {
    const m = this.map;
    let roads = 0, open = 0;
    const crossings = [];
    for (let i = 0; i < m.segments; i++) {
      if (m.kind[i] === 3 || (m.county[m.a[i]] === number) === (m.county[m.b[i]] === number)) continue;
      roads++;
      if (!this.closed[i]) open++;
      crossings.push(i);
    }
    const outside = [];
    for (let i = 0; i < m.nodes; i++) if (m.county[i] !== number) outside.push([0, 0, i]);
    const found = this.search(outside, false);
    let people = 0, stuck = 0;
    const places = [];
    this.people.forEach((p, i) => {
      if (p.county !== number || !p.at) return;
      people += p.count;
      const out = Number.isFinite(this.reach(found, p.at).seconds);
      if (!out) stuck += p.count;
      places.push({ i, cut: !out });
    });
    return { roads, open, crossings, people, stuck, places };
  }
}
