// The controls, the answer in words, and the table.
import { RoadMap } from "./map.js";

const $ = (id) => document.getElementById(id);
const CAN = { hospital: "a hospital emergency room", fire_station: "a fire station", school: "a school" };
// People go to a hospital or a school. A fire engine comes to them.
const reach = (service, who, how, can = false) => (service === "fire_station"
  ? `a fire engine ${can ? "can still" : "can't"} reach ${who} ${how}` : `${who} ${can ? "can still" : "can't"} reach ${CAN[service]} ${how}`);
const number = (n) => Math.round(n).toLocaleString("en-US");
const percent = (part, whole) => {
  const p = (100 * part) / whole;
  return part && p < 1 ? "under 1%" : part < whole && p > 99 ? "over 99%" : `${Math.round(p)}%`;
};
const minutes = (s) => (s < 60 ? "under a minute" : s < 90 ? "1 minute" : s < 5400 ? `${Math.round(s / 60)} minutes`
  : `${Math.floor(Math.round(s / 60) / 60)} hr ${Math.round(s / 60) % 60} min`);

/* The worker */
const worker = new Worker("worker.js", { type: "module" });
const waiting = new Map();
let ticket = 0, onProgress = null;
worker.onmessage = ({ data }) => {
  if (data.progress !== undefined) return onProgress?.(data.progress);
  const { resolve, reject } = waiting.get(data.id);
  waiting.delete(data.id);
  if (data.error) reject(new Error(data.error)); else resolve(data.result);
};
worker.onerror = () => fail();
const ask = (job, input) => new Promise((resolve, reject) => {
  waiting.set(++ticket, { resolve, reject });
  worker.postMessage({ id: ticket, job, input });
});

const state = { cause: "flood", level: 100, bridges: false, share: 2, seed: 1, hand: [], ask: "everyone",
  service: "hospital", county: 0, place: null, from: null, to: null };
let map, area, showing;

function fail() {
  $("answer").classList.remove("busy");
  $("says").textContent = "The road map didn't load.";
  $("also").textContent = "Reload the page to try again. It needs a browser from 2023 or later.";
}

/* The address holds the choices, never a place someone picked. */
function readAddress() {
  const q = new URLSearchParams(location.hash.slice(1));
  const pick = (key, allowed) => { if (allowed.includes(q.get(key))) state[key] = q.get(key); };
  const count = (key, low, high) => { const v = Number(q.get(key)); if (q.has(key) && v >= low && v <= high) state[key] = v; };
  pick("cause", ["flood", "random", "nothing"]);
  pick("ask", ["everyone", "place", "trip", "county"]);
  pick("service", Object.keys(CAN));
  count("level", 0, 100); count("share", 0, 10); count("seed", 1, 1e6);
  state.level = Math.round(state.level / 5) * 5; state.share = Math.round(state.share * 2) / 2; state.seed = Math.round(state.seed);
  if (q.has("bridges")) state.bridges = q.get("bridges") === "flood";
  const c = area.counties.findIndex((x) => x.name.toLowerCase() === (q.get("county") ?? "").toLowerCase());
  if (c >= 0) state.county = c;
}
function writeAddress() {
  const q = new URLSearchParams({ cause: state.cause });
  if (state.cause === "flood") { q.set("level", state.level); q.set("bridges", state.bridges ? "flood" : "open"); }
  if (state.cause === "random") { q.set("share", state.share); q.set("seed", state.seed); }
  q.set("ask", state.ask);
  if (state.ask === "everyone" || state.ask === "place") q.set("service", state.service);
  if (state.ask === "county") q.set("county", area.counties[state.county].name);
  history.replaceState(null, "", `#${q}`);
}

/* Controls */
function showControls() {
  for (const name of ["cause", "ask"]) {
    document.querySelector(`input[name=${name}][value=${state[name]}]`).checked = true;
    for (const part of document.querySelectorAll(`[data-${name}]`)) part.hidden = !part.dataset[name].split(" ").includes(state[name]);
  }
  $("level").value = state.level; $("level-text").textContent = `${state.level}%`;
  $("level").setAttribute("aria-valuetext", `${state.level} percent of a full flood`);
  $("bridges").checked = state.bridges;
  $("share").setAttribute("aria-valuetext", `${state.share} percent of roads`);
  $("share").value = state.share; $("share-text").textContent = `${state.share}%`;
  $("service").value = state.service; $("county").value = state.county;
  for (const key of ["place", "from", "to"]) $(key).value = state[key]?.town ?? "";
  $("undo").hidden = !state.hand.length;
  $("undo").textContent = closedByHand() === 1 ? "Reopen it" : "Reopen all";
}

/** Roads closed by hand, the way people count them: by name. The map cuts one road into many stretches. */
function closedByHand() {
  const names = new Set(state.hand.map((r) => map.map.names[map.map.name[r]] || r));
  return names.size;
}

const scene = () => ({ cause: state.cause, level: state.level / 100, bridges: state.bridges ? "all" : "open",
  share: state.share / 100, seed: state.seed, hand: state.hand });
const question = () => ({ ask: state.ask, service: state.service, county: state.county + 1,
  place: state.place?.spot, from: state.from?.spot, to: state.to?.spot });

function cause() {
  const count = closedByHand(), mine = count === 1 ? "road you closed" : count ? `${number(count)} roads you closed` : "";
  const plus = mine ? `, with the ${mine}` : "";
  if (state.cause === "flood" && state.level) return `In this simulated flood${plus}`;
  if (state.cause === "random" && state.share) return `With ${state.share}% of roads failing at random${mine ? `, and the ${mine}` : ""}`;
  return mine ? `With the ${mine}` : "On a normal day";
}
const normalDay = () => cause() === "On a normal day";

/* Answers */
let running = false, again = false;
async function update() {
  showControls(); writeAddress(); python();
  if (running) { again = true; return; }
  running = true;
  $("answer").classList.add("busy");
  try {
    do { again = false; const q = question(), result = await ask("ask", { scene: scene(), question: q }); if (!again) show(result, q); } while (again);
    $("answer").classList.remove("busy");
  } catch (error) { console.error(error); fail(); }
  running = false;
}

const row = (cells) => { const tr = document.createElement("tr"); cells.forEach((text, i) => { const cell = document.createElement(i ? "td" : "th"); if (!i) cell.scope = "row"; cell.textContent = text; tr.append(cell); }); return tr; };
function table(caption, head, rows) {
  const t = $("table"), top = document.createElement("thead"), body = document.createElement("tbody"), tr = document.createElement("tr");
  for (const h of head) { const th = document.createElement("th"); th.scope = "col"; th.textContent = h; tr.append(th); }
  top.append(tr); body.append(...rows.map(row));
  const c = document.createElement("caption"); c.textContent = caption;
  t.replaceChildren(c, top, body);
}
const say = (main, more = "") => { $("says").textContent = main; $("also").textContent = more; };

function show(result, q) {
  showing = result;
  map.closed = result.closed;
  map.showWater = state.cause === "flood";
  const m = (map.marks = { county: q.ask === "county" ? q.county : 0 }), when = cause();
  if (q.ask === "everyone" || q.ask === "place") m.services = area.services[q.service].places.map(([, lat, lon]) => [lon, lat]);
  if (q.ask === "everyone") everyone(result.everyone, when, m);
  else if (q.ask === "county") county(result.county, when, m, q);
  else if (q.ask === "place") place(result, when, m);
  else trip(result, when, m);
  legend(q); map.draw();
}

function everyone(r, when, m) {
  const what = CAN[r.service], people = number(r.people);
  m.people = r.places.map((p) => ({ lat: area.people[p.i][0], lon: area.people[p.i][1], count: area.people[p.i][2], cut: p.cut })).sort((a, b) => a.cut - b.cut);
  const info = area.services[r.service], full = state.cause === "flood" && state.level === 100 && !state.hand.length;
  if (normalDay()) say(`On a normal day, ${percent(r.within[30][0], r.people)} of ${people} people are within 30 minutes of ${what}.`, "Now close some roads.");
  else say(`${when}, ${r.cut ? `${reach(r.service, `${number(r.cut)} of ${people} people`, "by road")}. That's ${percent(r.cut, r.people)}.` : `${reach(r.service, `all ${people} people`, "by road", true)}.`}`,
    `On a normal day ${r.service === "fire_station" ? "one can reach them all" : "all of them can"}, and ${percent(r.within[30][0], r.people)} are within 30 minutes${r.service === "fire_station" ? " of a station" : ""}.`
    + (state.cause === "random" && state.share ? " This is one random draw." : "")
    + (full ? ` This is one simulated flood. Across ${info.runs} of them, the average is ${Math.round(100 * info.average[state.bridges ? 1 : 0])}%.` : ""));
  const all = area.people.reduce((n, p) => n + p[2], 0);
  table(`People in the eight counties, by drive time to ${what}.` + (all > r.people ? ` Leaves out ${number(all - r.people)} people whose Census point isn't near a mapped road.` : ""),
    ["", "Normal day", "Now"], [15, 30, 60].map((l) => [`Within ${l} minutes`, ...r.within[l].map((n) => `${number(n)} (${percent(n, r.people)})`)])
      .concat([["Can still get there, but more than a minute slower", "0", `${number(r.longer)} (${percent(r.longer, r.people)})`], ["Cut off", "0", `${number(r.cut)} (${percent(r.cut, r.people)})`]]));
}

function place({ before, now }, when, m) {
  const p = state.place, what = CAN[state.service], names = area.services[state.service].places;
  m.pins = [[p.lon, p.lat, "A"]]; m.now = now?.segments;
  if (!now) m.before = before?.segments;
  const at = (r) => names[r.place][0], where = p.name;
  if (!before) say(`${where} has no route to ${what} on this map, even on a normal day.`);
  else if (normalDay()) say(`On a normal day, ${where} is ${minutes(before.seconds)} from ${what}.`, `The nearest is ${at(before)}.`);
  else if (!now) say(`${when}, ${reach(state.service, where, "by road")}.`, `On a normal day it's ${minutes(before.seconds)} from ${at(before)}.`);
  else say(`${when}, ${reach(state.service, where, `in ${minutes(now.seconds)}`, true)}.`, slower(before.seconds, now.seconds) + (now.place !== before.place ? ` The nearest with an open road is ${at(now)}, instead of ${at(before)}.` : ` The nearest is ${at(now)}.`));
  table(`From ${where} to ${what}.`, ["", "Normal day", "Now"], [["Drive time", before ? minutes(before.seconds) : "No route", now ? minutes(now.seconds) : "No route"], ["Nearest", before ? at(before) : "None", now ? at(now) : "None"]]);
}
const slower = (a, b) => (b - a < 45 ? "That's about the same as on a normal day." : `That's ${minutes(b - a)} longer than on a normal day.`);

function trip({ before, now }, when, m) {
  const { from, to } = state, name = `${from.name} to ${to.name}`;
  m.pins = [[from.lon, from.lat, "A"], [to.lon, to.lat, "B"]]; m.now = now?.segments;
  if (!now || !before || now.seconds - before.seconds > 45) m.before = before?.segments;
  if (!before) say(`This map has no route from ${name}.`);
  else if (normalDay()) say(`On a normal day, ${name} takes ${minutes(before.seconds)}.`, "Now close some roads.");
  else if (!now) say(`${when}, there is no route from ${name}.`, `On a normal day it takes ${minutes(before.seconds)}.`);
  else say(`${when}, ${name} takes ${minutes(now.seconds)}.`, slower(before.seconds, now.seconds));
  table(`${name}, by road.`, ["", "Normal day", "Now"], [["Drive time", before ? minutes(before.seconds) : "No route", now ? minutes(now.seconds) : "No route"]]);
}

function county(r, when, m, q) {
  const name = `${area.counties[q.county - 1].name} County`;
  m.people = r.places.map((p) => ({ lat: area.people[p.i][0], lon: area.people[p.i][1], count: area.people[p.i][2], cut: p.cut })).sort((a, b) => a.cut - b.cut);
  if (normalDay()) say(`${name} has ${number(r.roads)} roads across its line.`, "That leaves out driveways and other service roads. Now close some roads.");
  else say(`${when}, ${number(r.stuck)} of ${number(r.people)} people in ${name} can't leave it by road. That's ${percent(r.stuck, r.people)}.`,
    `${number(r.open)} of the ${number(r.roads)} roads across the county line are open where they cross it.`);
  table(`Getting out of ${name}. Leaves out driveways and other service roads.`, ["", "Normal day", "Now"], [["Roads open where they cross the county line", number(r.roads), number(r.open)], ["People who can't leave by road", "0", `${number(r.stuck)} (${percent(r.stuck, r.people)})`]]);
}

function legend(q) {
  const mark = { water: '<rect width="22" height="14" rx="3" fill="#1c5f97"/>', shut: '<path d="M1 7h20" stroke="#ff7a1a" stroke-width="4"/>',
    ok: '<circle cx="11" cy="7" r="5.500" fill="#6ee7a855" stroke="#a9f5cd" stroke-width="1.600"/>',
    cut: '<circle cx="11" cy="7" r="6.500" fill="#ffc83d"/><path d="m8 4 6 6m0-6-6 6" stroke="#1b1200" stroke-width="1.800"/>',
    place: '<rect x="4" width="14" height="14" fill="#fff"/><path d="M7 7h8M11 3v8" stroke="#00694b" stroke-width="2.600"/>',
    now: '<path d="M1 7h20" stroke="#6ee7a8" stroke-width="5"/>', before: '<path d="M2 7h20" stroke="#fff" stroke-width="5" stroke-dasharray="2 5" stroke-linecap="round"/>' };
  const { marks: m } = map, items = [];
  if (map.showWater) items.push(["water", "Mapped flood zone"]);
  if (!normalDay()) items.push(["shut", "Closed road"]);
  if (m.people) items.push(["ok", q.ask === "county" ? "Can leave the county" : "Can still get there"], ["cut", "Cut off (larger means more people)"]);
  if (m.services) items.push(["place", { hospital: "Emergency room", fire_station: "Fire station", school: "School" }[q.service]]);
  if (m.now) items.push(["now", "Route now"]);
  if (m.before) items.push(["before", "Route on a normal day"]);
  $("legend").replaceChildren(...items.map(([key, text]) => {
    const li = document.createElement("li"), icon = document.createElement("template");
    icon.innerHTML = `<svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true">${mark[key]}</svg>`;
    li.append(icon.content, text); return li;
  }));
}

function python() {
  const flood = state.cause === "flood", service = state.service;
  $("python").textContent = `from gravel import services
from gravel.datasets import ${flood ? "nfhl, " : ""}osm
from gravel.services import us

area = (-83.30, 35.30, -83.10, 35.45)   # west, south, east, north
roads = osm.load("my_area.osm.pbf")     # cut from a download.geofabrik.de file
places = us.facilities(area, services="${service}")
people = us.population(area)
${flood ? "zones, _ = nfhl.fetch(area)             # FEMA's flood zones; keep the area small\nchance = nfhl.edge_probabilities(roads, zones)\n" : `chance = [${state.cause === "random" && state.share ? state.share / 100 : 0.02}] * roads.edge_count  # every road at the same risk\n`}
result = services.access(roads, places, people, edge_probabilities=chance, runs=100)
print(result.summary())`;
}

/* Many random draws */
$("many").onclick = async () => {
  if (running) return;
  running = true; $("many").disabled = true;
  const q = question(), draws = 50;
  onProgress = (done) => { $("many").textContent = `${Math.round(100 * done)}%`; };
  const { shares, base } = await ask("many", { scene: scene(), question: q, draws }).catch(() => ({ shares: [] }));
  running = false; $("many").disabled = false; $("many").textContent = "Average 50 draws";
  if (again) return void update();
  if (!shares.length) return;
  const when = `Over ${draws} random draws with ${state.share}% of roads failing`;
  if (base) {
    const mean = shares.reduce((a, b) => a + b, 0) / draws, sorted = [...shares].sort((a, b) => a - b);
    say(`${when}, ${percent(mean, base)} of people are cut off on average.`, `The middle 80% of draws run from ${percent(sorted[5], base)} to ${percent(sorted[44], base)}. The map still shows a single draw.`);
  } else {
    const got = shares.filter((v) => v !== null).sort((a, b) => a - b), cut = draws - got.length;
    say(`${when}, there is no route in ${cut} of ${draws}.`, got.length ? `When there is one, the typical time is ${minutes(got[got.length >> 1])}. The map still shows a single draw.` : "");
  }
};

/* Choices */
const set = (change) => { Object.assign(state, change); update(); };
for (const input of document.querySelectorAll("input[type=radio]")) input.onchange = () => { set({ [input.name]: input.value }); if (input.name === "ask") frame(); };
$("level").oninput = () => set({ level: Number($("level").value) });
$("bridges").onchange = () => set({ bridges: $("bridges").checked });
$("share").oninput = () => set({ share: Number($("share").value) });
$("again").onclick = () => set({ seed: state.seed + 1 });
$("service").onchange = () => set({ service: $("service").value });
$("county").onchange = () => { set({ county: Number($("county").value) }); frame(); };
$("choices").onsubmit = (e) => e.preventDefault();
for (const key of ["place", "from", "to"]) $(key).onchange = () => { const t = $(key).value; if (t !== "") { set({ [key]: town(Number(t)) }); frame(); } };

function town(i) {
  const [name, lat, lon, st] = area.towns[i], hit = map.nearest(lon, lat, { meters: 5000 });
  return { spot: hit.spot, lon: hit.lon, lat: hit.lat, name: `${name}, ${st}`, town: i };
}
/** Bring the question's places into view. */
function frame() {
  const pins = state.ask === "place" ? [state.place] : state.ask === "trip" ? [state.from, state.to] : [];
  if (state.ask === "county") {
    const all = area.counties[state.county].rings.flat(), x = all.map((p) => p[0]), y = all.map((p) => p[1]);
    map.fit(Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y), 24);
  } else if (pins.length) {
    const x = pins.map((p) => p.lon), y = pins.map((p) => p.lat), room = pins.length > 1 ? 0.03 : 0.16;
    map.fit(Math.min(...x) - room, Math.min(...y) - room, Math.max(...x) + room, Math.max(...y) + room, 30);
  } else map.whole();
}

/* Closing roads by hand */
let toastTimer;
const toast = (text) => { $("toast").textContent = text; clearTimeout(toastTimer); toastTimer = setTimeout(() => { if (!closing()) $("toast").textContent = ""; }, 4000); };
const closing = () => $("hand").getAttribute("aria-pressed") === "true";
$("hand").onclick = () => {
  const on = !closing();
  $("hand").setAttribute("aria-pressed", on); $("hand").textContent = on ? "Done closing roads" : "Close roads yourself";
  $("by-name").hidden = !on; $("marks").classList.toggle("aim", on);
  if (on) listRoads();
  $("toast").textContent = on ? "Tap a road to close it, or tap it again to reopen it. Zoom in for small roads." : "";
};
$("undo").onclick = () => { toast("Reopened."); set({ hand: [] }); $("hand").focus(); };
const roadName = (r) => map.map.names[map.map.name[r]] || "an unnamed road";
function listRoads() {
  const seen = new Set(), { kind, road, name, names, first, x, y } = map.map, [west, south, east, north] = map.bounds();
  map.within(west, south, east, north, (i) => {
    if (kind[i] > 2 || x[first[i]] < west || x[first[i]] > east || y[first[i]] < south || y[first[i]] > north) return;
    const n = names[name[road[i]]]; if (n) seen.add(n);
  });
  $("road-names").replaceChildren(...[...seen].sort().slice(0, 3000).map((n) => { const o = document.createElement("option"); o.value = n; return o; }));
}
$("road-name").onfocus = $("road-name").onpointerenter = listRoads;
$("road-name").onchange = () => {
  const wanted = $("road-name").value.trim().toLowerCase(), found = new Set(), { road, name, names, first, x, y } = map.map, [west, south, east, north] = map.bounds();
  if (!wanted) return;
  map.within(west, south, east, north, (i) => {
    if (x[first[i]] >= west && x[first[i]] <= east && y[first[i]] >= south && y[first[i]] <= north && names[name[road[i]]].toLowerCase() === wanted) found.add(road[i]);
  });
  if (!found.size) return toast(`No road called ${$("road-name").value} is in view.`);
  toast(`Closed every ${$("road-name").value} in view: ${number(found.size)} ${found.size === 1 ? "stretch" : "stretches"} of road.`); $("road-name").value = "";
  set({ hand: [...new Set([...state.hand, ...found])] });
};

/* Taps, drags and keys */
function tap(px, py) {
  const [lon, lat] = map.at(px, py), scale = 111320 / map.view.z;
  if (closing()) {
    const hit = map.nearest(lon, lat, { meters: 22 * scale, seen: true });
    if (!hit) return toast("There's no road there. Zoom in to see small ones.");
    const r = map.map.road[hit.segment], had = state.hand.includes(r);
    if (!had && map.closed[hit.segment]) return toast(`${roadName(r)} is already closed.`.replace(/^a/, "A"));
    toast(`${had ? "Reopened" : "Closed"} ${roadName(r)}.`);
    return set({ hand: had ? state.hand.filter((v) => v !== r) : [...state.hand, r] });
  }
  if (state.ask !== "place" && state.ask !== "trip") return;
  const hit = map.nearest(lon, lat);
  if (!hit) return toast("That spot isn't near a mapped road.");
  if (hit.meters > 500) toast(`The nearest mapped road is ${(hit.meters / 1609.34).toFixed(1)} miles from there.`);
  const spot = { spot: hit.spot, lon: hit.lon, lat: hit.lat, town: "" };
  if (state.ask === "place") return set({ place: { ...spot, name: "the place you picked" } });
  const far = (p) => { const [a, b] = map.px(p.lon, p.lat); return Math.hypot(a - px, b - py); };
  const which = far(state.from) <= far(state.to) ? "from" : "to";
  set({ [which]: { ...spot, name: which === "from" ? "pin A" : "pin B" } });
}

const pad = $("marks"), touches = new Map();
let moved = 0, spread = 0;
const inside = (e) => { const r = pad.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
pad.onpointerdown = (e) => { if (!map) return; pad.setPointerCapture(e.pointerId); touches.set(e.pointerId, inside(e)); if (touches.size === 1) moved = 0; else moved = 99; spread = 0; };
pad.onpointermove = (e) => {
  const last = touches.get(e.pointerId); if (!last) return;
  const here = inside(e); touches.set(e.pointerId, here);
  if (touches.size === 1) { moved += Math.hypot(here[0] - last[0], here[1] - last[1]); if (moved > 6) map.move(here[0] - last[0], here[1] - last[1]); return; }
  const [p, q] = [...touches.values()], wide = Math.hypot(p[0] - q[0], p[1] - q[1]);
  if (spread) map.zoom(wide / spread, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  spread = wide;
};
pad.onpointerup = (e) => { const was = touches.delete(e.pointerId); spread = 0; if (was && moved <= 6 && !touches.size) tap(...inside(e)); };
pad.onpointercancel = (e) => { touches.delete(e.pointerId); spread = 0; };
pad.addEventListener("wheel", (e) => { if (!map) return; e.preventDefault(); map.zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 180), ...inside(e)); }, { passive: false });
pad.onkeydown = (e) => {
  const step = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
  if (!map || e.metaKey || e.ctrlKey || e.altKey) return;
  if (step) map.move(...step); else if (e.key === "+" || e.key === "=") map.zoom(1.4); else if (e.key === "-") map.zoom(1 / 1.4); else return;
  e.preventDefault();
};
$("in").onclick = () => map?.zoom(1.6); $("out").onclick = () => map?.zoom(1 / 1.6); $("whole").onclick = () => map?.whole();

/* Start */
try {
  const data = await ask("load");
  area = data.area;
  map = new RoadMap($("roads"), $("marks"), data);
  $("county").replaceChildren(...area.counties.map((c, i) => new Option(`${c.name}, NC`, i)));
  for (const list of document.querySelectorAll(".towns")) list.replaceChildren(new Option("A spot on the map", ""), ...area.towns.map(([n, , , st], i) => new Option(`${n}, ${st}`, i)));
  const find = (n) => town(area.towns.findIndex((t) => t[0] === n && t[3] === "NC"));
  state.place = find("Cashiers"); state.from = find("Sylva"); state.to = find("Franklin"); state.county = area.counties.findIndex((c) => c.name === "Jackson");
  readAddress();
  addEventListener("hashchange", () => { readAddress(); update(); frame(); });
  if (state.ask !== "everyone") frame();
  await update();
  document.documentElement.dataset.ready = "yes";
} catch (error) { console.error(error); fail(); }
