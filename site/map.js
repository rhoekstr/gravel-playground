// Draws the map and turns taps into spots on a road.
const CELL = 0.02;
const SHOW = [0, 380, 2600, 9000];            // zoom, in pixels per degree, at which each kind of road appears
const WIDE = [2.2, 1.4, 1, 0.8];
const METERS = 111320;
const TILE = 0.25;
const RISE = 0.006;                            // how far water spreads as it rises, in degrees

export class RoadMap {
  constructor(base, top) {
    Object.assign(this, { base, top, marks: {}, wet: 1 });
    new ResizeObserver(() => { this.size(); this.draw(); }).observe(top);
  }

  /** Show another road map. */
  use(data) {
    Object.assign(this, { data, water: null, tiles: null, ...data, closed: new Uint8Array(data.map.a.length), marks: {} });
    const [west, south, east, north] = data.box;
    this.box = { west, south, east, north };
    this.squash = Math.cos((((south + north) / 2) * Math.PI) / 180);
    this.tiles = data.map.tiles?.map((t) => t.key.split("_").map((v) => v * TILE));
    this.index();
    if (data.zones) this.readZones();
    this.size();
    this.view ??= { lon: (west + east) / 2, lat: (south + north) / 2, z: 600 };
  }

  index() {
    const { first, x, y } = this.map, count = first.length - 1, { west, south, east, north } = this.box;
    this.cols = Math.ceil((east - west) / CELL) + 4;
    this.rows = Math.ceil((north - south) / CELL) + 4;
    const cell = new Int32Array(count), long = [];
    for (let i = 0; i < count; i++) {
      let lo = Infinity, hi = -Infinity, bo = Infinity, to = -Infinity;
      for (let k = first[i]; k < first[i + 1]; k++) {
        if (x[k] < lo) lo = x[k]; if (x[k] > hi) hi = x[k];
        if (y[k] < bo) bo = y[k]; if (y[k] > to) to = y[k];
      }
      if (hi - lo > CELL || to - bo > CELL) { long.push(i); cell[i] = -1; } else cell[i] = this.cellOf((lo + hi) / 2, (bo + to) / 2);
    }
    this.long = Int32Array.from(long);
    const start = new Int32Array(this.cols * this.rows + 1);
    for (const c of cell) if (c >= 0) start[c + 1]++;
    for (let i = 0; i < start.length - 1; i++) start[i + 1] += start[i];
    const next = start.slice(), list = new Int32Array(start[start.length - 1]);
    for (let i = 0; i < count; i++) if (cell[i] >= 0) list[next[cell[i]]++] = i;
    this.cells = { start, list };
  }

  cellOf(lon, lat) {
    const c = Math.min(this.cols - 1, Math.max(0, Math.floor((lon - this.box.west) / CELL) + 2));
    const r = Math.min(this.rows - 1, Math.max(0, Math.floor((lat - this.box.south) / CELL) + 2));
    return r * this.cols + c;
  }

  /** Calls `use` with every segment that may touch a box. */
  within(west, south, east, north, use) {
    const { start, list } = this.cells;
    const a = this.cellOf(west - CELL, south - CELL), b = this.cellOf(east + CELL, north + CELL);
    for (let r = Math.floor(a / this.cols); r <= Math.floor(b / this.cols); r++) {
      const from = start[r * this.cols + (a % this.cols)], to = start[r * this.cols + (b % this.cols) + 1];
      for (let k = from; k < to; k++) use(list[k]);
    }
    for (const i of this.long) use(i);
  }

  readZones() {
    const bytes = this.zones, size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size)));
    const planes = bytes.subarray(4 + size), n = planes.length / 4;
    const whole = (i) => planes[i] | (planes[i + n] << 8) | (planes[i + 2 * n] << 16) | (planes[i + 3 * n] << 24);
    this.water = [new Path2D(), new Path2D()];
    let at = 0, lon = 0, lat = 0;
    head.counts.forEach((count, ring) => {
      const path = this.water[ring < head.rings[0] ? 0 : 1];
      for (let k = 0; k < count; k++) {
        lon += whole(at++); lat += whole(at++);
        const px = (lon / 1e4) * this.squash, py = -lat / 1e4;
        if (k) path.lineTo(px, py); else path.moveTo(px, py);
      }
      path.closePath();
    });
  }

  size() {
    const { width, height } = this.top.getBoundingClientRect();
    this.w = width || 600; this.h = height || 400;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [this.base, this.top]) { c.width = Math.round(this.w * this.dpr); c.height = Math.round(this.h * this.dpr); }
  }

  /** Fit some outlines, or the whole map. */
  whole(counties) {
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (const c of counties ?? []) for (const ring of c.rings) for (const [x, y] of ring) {
      if (x > 0) continue;  // islands across the date line
      west = Math.min(west, x); east = Math.max(east, x); south = Math.min(south, y); north = Math.max(north, y);
    }
    if (west > east) ({ west, south, east, north } = this.box);
    this.fit(west, south, east, north, 14);
  }

  fit(west, south, east, north, pad = 40) {
    this.view = { lon: (west + east) / 2, lat: (south + north) / 2,
      z: Math.min((this.w - 2 * pad) / ((east - west) * this.squash || 1e-3), (this.h - 2 * pad) / (north - south || 1e-3), 40000) };
    this.draw();
  }

  px(lon, lat) {
    const { view: v } = this;
    return [this.w / 2 + (lon - v.lon) * this.squash * v.z, this.h / 2 - (lat - v.lat) * v.z];
  }

  at(px, py) {
    const { view: v } = this;
    return [v.lon + (px - this.w / 2) / (this.squash * v.z), v.lat - (py - this.h / 2) / v.z];
  }

  bounds() {
    const [west, north] = this.at(0, 0), [east, south] = this.at(this.w, this.h);
    return [west, south, east, north];
  }

  move(dx, dy) {
    const { view: v } = this;
    v.lon -= dx / (this.squash * v.z); v.lat += dy / v.z;
    this.keepIn(); this.draw();
  }

  zoom(by, px = this.w / 2, py = this.h / 2) {
    const [lon, lat] = this.at(px, py), { view: v } = this;
    v.z = Math.min(250000, Math.max(120, v.z * by));
    const [lon2, lat2] = this.at(px, py);
    v.lon += lon - lon2; v.lat += lat - lat2;
    this.keepIn(); this.draw();
  }

  keepIn() {
    const { view: v, box: b } = this;
    v.lon = Math.min(b.east, Math.max(b.west, v.lon)); v.lat = Math.min(b.north, Math.max(b.south, v.lat));
  }

  draw() {
    if (this.waiting || !this.map) return;
    this.waiting = true;
    requestAnimationFrame(() => { this.waiting = false; this.drawRoads(); this.drawMarks(); });
  }

  drawRoads() {
    const c = this.base.getContext("2d"), { map, view: v, dpr } = this, { first, x, y, kind } = map;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.base.width, this.base.height);
    if (this.tiles) {  // the part of the map that is loaded
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.fillStyle = "#0f2c47";
      for (const [x, y] of this.tiles) { const [px, py] = this.px(x, y + TILE), [qx, qy] = this.px(x + TILE, y); c.fillRect(px - 0.5, py - 0.5, qx - px + 1, qy - py + 1); }
    }
    if (this.water) {
      c.setTransform(dpr * v.z, 0, 0, dpr * v.z, dpr * (this.w / 2 - v.lon * this.squash * v.z), dpr * (this.h / 2 + v.lat * v.z));
      c.lineJoin = "round";
      if (this.wet > 0) {
        c.fillStyle = "#1a5a8f"; c.fill(this.water[1], "evenodd");
        c.fillStyle = "#2a83c9"; c.fill(this.water[0], "evenodd");
        if (this.wet < 1) {  // water rises from the middle of each zone outward
          c.globalCompositeOperation = "destination-out"; c.lineWidth = RISE * (1 - this.wet) ** 1.5;
          c.stroke(this.water[1]); c.stroke(this.water[0]);
          c.globalCompositeOperation = "source-over";
        }
      }
      // The mapped zones, outlined before the water comes. Most are thin valleys, so this is what shows from far away.
      c.lineWidth = (0.8 + 1.4 * this.wet) / v.z;
      c.strokeStyle = this.wet > 0 ? "#2a83c9" : "#2f6d9e";
      c.stroke(this.water[1]); c.stroke(this.water[0]);
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const kx = this.squash * v.z, ox = this.w / 2 - v.lon * kx, oy = this.h / 2 + v.lat * v.z;
    const open = [new Path2D(), new Path2D(), new Path2D(), new Path2D()], shut = [new Path2D(), new Path2D()];
    const rough = v.z < 1500, [west, south, east, north] = this.bounds();
    this.within(west, south, east, north, (i) => {
      const k = kind[i], gone = this.closed[i];
      if (v.z < SHOW[k] && !(gone && (k < 3 || v.z > 2600))) return;
      const path = gone ? shut[k < 2 ? 0 : 1] : open[k];
      const a = first[i], b = first[i + 1] - 1;
      path.moveTo(ox + x[a] * kx, oy - y[a] * v.z);
      if (!(rough && k > 1)) for (let p = a + 1; p < b; p++) path.lineTo(ox + x[p] * kx, oy - y[p] * v.z);
      path.lineTo(ox + x[b] * kx, oy - y[b] * v.z);
    });
    const grow = Math.min(2.6, Math.max(0.75, Math.sqrt(v.z / 2500)));
    c.lineCap = c.lineJoin = "round";
    ["#c4d4e2", "#8ea7bb", "#5f7b91", "#46606f"].forEach((color, k) => {
      c.strokeStyle = color; c.lineWidth = WIDE[k] * grow; c.stroke(open[k]);
    }, 0);
    c.strokeStyle = "#ff7a1a";
    c.lineWidth = 1.3 * grow; c.stroke(shut[1]);
    c.lineWidth = 2.8 * grow; c.stroke(shut[0]);
    if (v.z > 9000) this.streets(c, west, south, east, north);
  }

  /** Street names, along the street. */
  streets(c, west, south, east, north) {
    const { map: { first, x, y, kind, road, name, names }, view: v } = this, seen = new Map(), all = [];
    this.within(west, south, east, north, (i) => { if (v.z >= SHOW[kind[i]] && names[name[road[i]]]) all.push(i); });
    all.sort((p, q) => kind[p] - kind[q]);
    c.font = "600 12px system-ui, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.lineWidth = 3.5;
    for (const i of all) {
      const mid = (first[i] + first[i + 1] - 1) >> 1, [ax, ay] = this.px(x[mid], y[mid]), [bx, by] = this.px(x[mid + 1], y[mid + 1]);
      const px = (ax + bx) / 2, py = (ay + by) / 2, words = names[name[road[i]]], half = c.measureText(words).width / 2;
      if (px < 0 || py < 0 || px > this.w || py > this.h || Math.hypot(ax - bx, ay - by) < half * 0.9) continue;
      const near = seen.get(words) ?? []; if (near.some(([p, q]) => Math.hypot(p - px, q - py) < 260)) continue;
      if ([...seen.values()].flat().some(([p, q, h]) => Math.abs(p - px) < h + half && Math.abs(q - py) < 18)) continue;
      seen.set(words, [...near, [px, py, half]]);
      let turn = Math.atan2(by - ay, bx - ax);
      if (Math.abs(turn) > Math.PI / 2) turn += Math.PI;
      c.save(); c.translate(px, py); c.rotate(turn);
      c.strokeStyle = "#071a2ce6"; c.strokeText(words, 0, 0); c.fillStyle = "#dbe8f3"; c.fillText(words, 0, 0);
      c.restore();
    }
  }

  drawMarks() {
    const c = this.top.getContext("2d"), { marks: m } = this;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    this.counties.forEach((county) => {
      const mine = m.county === county.id;
      c.beginPath();
      for (const ring of county.rings) ring.forEach(([x, y], k) => { const [a, b] = this.px(x, y); if (k) c.lineTo(a, b); else c.moveTo(a, b); });
      c.strokeStyle = mine ? "#ffc83d" : "#ffffff66"; c.lineWidth = mine ? 3 : 1; c.setLineDash(mine ? [] : [5, 4]); c.stroke();
    });
    c.setLineDash([]);
    this.line(c, m.before, "#ffffff", 7, [2, 9]);
    this.line(c, m.now, "#062338", 10); this.line(c, m.now, "#6ee7a8", 6);
    for (const p of m.people ?? []) this.person(c, p);
    for (const [lon, lat] of m.services ?? []) {
      const [a, b] = this.px(lon, lat), r = (m.services.length > 60 && this.view.z < 1800) ? 3.5 : 8;
      c.fillStyle = "#fff"; c.strokeStyle = "#04111e"; c.lineWidth = 1.5;
      c.beginPath(); c.rect(a - r, b - r, 2 * r, 2 * r); c.fill(); c.stroke();
      if (r > 4) { c.strokeStyle = "#00694b"; c.lineWidth = 3; c.beginPath(); c.moveTo(a - 5, b); c.lineTo(a + 5, b); c.moveTo(a, b - 5); c.lineTo(a, b + 5); c.stroke(); }
    }
    this.names(c);
    for (const { lon, lat, letter } of m.pins ?? []) {
      const [a, b] = this.px(lon, lat);
      c.beginPath(); c.moveTo(a, b); c.bezierCurveTo(a - 4, b - 12, a - 13, b - 16, a - 13, b - 25);
      c.arc(a, b - 25, 13, Math.PI, 0); c.bezierCurveTo(a + 13, b - 16, a + 4, b - 12, a, b);
      c.fillStyle = "#ffc83d"; c.strokeStyle = "#04111e"; c.lineWidth = 2; c.fill(); c.stroke();
      c.fillStyle = "#111"; c.font = "700 14px system-ui, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(letter, a, b - 25);
    }
  }

  person(c, { lon, lat, count, cut }) {
    const [a, b] = this.px(lon, lat), r = Math.max(3, Math.sqrt(count) / 6 * Math.min(1.8, Math.max(0.75, this.view.z / 700)));
    c.beginPath(); c.arc(a, b, r, 0, 7);
    if (cut) {
      c.fillStyle = "#ffc83d"; c.fill(); c.strokeStyle = "#1b1200"; c.lineWidth = 1.2; c.stroke();
      const d = r * 0.5; c.lineWidth = Math.max(1.4, r / 5);
      c.beginPath(); c.moveTo(a - d, b - d); c.lineTo(a + d, b + d); c.moveTo(a + d, b - d); c.lineTo(a - d, b + d); c.stroke();
    } else { c.fillStyle = "#6ee7a855"; c.fill(); c.strokeStyle = "#a9f5cd"; c.lineWidth = 1.6; c.stroke(); }
  }

  line(c, segments, color, width, dash = []) {
    if (!segments) return;
    const { first, x, y } = this.map;
    c.beginPath();
    for (const i of segments) for (let k = first[i]; k < first[i + 1]; k++) {
      const [a, b] = this.px(x[k], y[k]); if (k > first[i]) c.lineTo(a, b); else c.moveTo(a, b);
    }
    c.strokeStyle = color; c.lineWidth = width; c.lineCap = c.lineJoin = "round"; c.setLineDash(dash); c.stroke(); c.setLineDash([]);
  }

  names(c) {
    c.font = "600 13px system-ui, sans-serif"; c.textAlign = "center"; c.textBaseline = "bottom"; c.lineWidth = 3.5;
    const taken = (this.marks.pins ?? []).map((p) => [...this.px(p.lon, p.lat), 16]);
    for (const [name, lat, lon] of this.towns) {  // biggest first
      if (taken.length > (this.view.z < 1500 ? 16 : 40)) break;
      const [a, b] = this.px(lon, lat), half = c.measureText(name).width / 2 + 3;
      if (a < 0 || b < 0 || a > this.w || b > this.h || taken.some(([p, q, h]) => Math.abs(p - a) < h + half && Math.abs(q - b) < 17)) continue;
      taken.push([a, b, half]);
      c.strokeStyle = "#071a2ce6"; c.strokeText(name, a, b - 9); c.fillStyle = "#fff"; c.fillText(name, a, b - 9);
    }
  }

  /** The nearest road to a point: `[segment, share of the way along, -1]`, how far, and where. */
  nearest(lon, lat, { meters = 2000, seen = false, usable = false } = {}) {
    const { first, x, y, kind, usable: good } = this.map, ky = METERS, kx = METERS * this.squash;
    let best = null;
    const look = (reach) => {
      best = null;
      this.within(lon - reach / kx, lat - reach / ky, lon + reach / kx, lat + reach / ky, (i) => {
        if (usable && !good[i]) return;
        if (seen && this.view.z < SHOW[kind[i]] && !(this.closed[i] && kind[i] < 3)) return;
        for (let k = first[i]; k < first[i + 1] - 1; k++) {
          const ax = (x[k] - lon) * kx, ay = (y[k] - lat) * ky, bx = (x[k + 1] - lon) * kx, by = (y[k + 1] - lat) * ky;
          const dx = bx - ax, dy = by - ay, t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
          const far = Math.hypot(ax + t * dx, ay + t * dy);
          if (!best || far < best.meters) best = { meters: far, segment: i, k, t };
        }
      });
      return best && best.meters <= reach;
    };
    if (!look(Math.min(300, meters)) && !look(meters)) return null;
    const { segment: s, k, t } = best;
    let before = 0, total = 0;
    for (let p = first[s]; p < first[s + 1] - 1; p++) {
      const step = Math.hypot((x[p + 1] - x[p]) * kx, (y[p + 1] - y[p]) * ky);
      if (p < k) before += step; else if (p === k) before += step * t;
      total += step;
    }
    return { ...best, spot: [s, total ? before / total : 0, -1], lon: x[k] + t * (x[k + 1] - x[k]), lat: y[k] + t * (y[k + 1] - y[k]) };
  }
}
