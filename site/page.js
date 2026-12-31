// The controls, the answer in words, and the table.
import { iconSvg } from "./icons.js";
import { RoadMap } from "./map.js";

const $ = (id) => document.getElementById(id);
const CAN = { emergency: "an emergency room", hospital: "a hospital", fire_station: "a fire station", police: "a police station",
  school: "a school", community: "the rest of the community" };
const TITLE = { emergency: "Emergency rooms", hospital: "Any hospital", fire_station: "Fire stations", police: "Police", school: "Schools", community: "The community" };
const PIN = { emergency: "Emergency room", hospital: "Hospital", fire_station: "Fire station", police: "Police station", school: "School" };
const COMES = { fire_station: "a fire engine", police: "police" };  // these drive to people
const goal = () => (state.need === "destination" ? state.target.name : CAN[state.need]);
const reach = (who, how, can = false) => (COMES[state.need]
  ? `${COMES[state.need]} ${can ? "can still" : "can't"} reach ${who} ${how}` : `${who} ${can ? "can still" : "can't"} reach ${goal()} ${how}`);
const number = (n) => Math.round(n).toLocaleString("en-US");
const percent = (part, whole) => {
  const p = whole ? (100 * part) / whole : 0;
  return part && p < 1 ? "under 1%" : part < whole && p > 99 ? "over 99%" : `${Math.round(p)}%`;
};
const minutes = (s) => (s < 60 ? "under a minute" : s < 90 ? "1 minute" : s < 5400 ? `${Math.round(s / 60)} minutes`
  : `${Math.floor(Math.round(s / 60) / 60)} hr ${Math.round(s / 60) % 60} min`);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const still = matchMedia("(prefers-reduced-motion: reduce)");

/* Workers: one for the map of the whole country, one for the flood map. */
function helper() {
  const worker = new Worker("worker.js", { type: "module" }), waiting = new Map();
  let ticket = 0;
  const call = (job, input, onProgress) => new Promise((resolve, reject) => {
    waiting.set(++ticket, { resolve, reject, onProgress });
    worker.postMessage({ id: ticket, job, input });
  });
  worker.onmessage = ({ data }) => {
    if (data.progress !== undefined || data.part) return waiting.get(data.id)?.onProgress?.(data);
    const { resolve, reject } = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) reject(new Error(data.error)); else resolve(data.result);
  };
  worker.onerror = () => fail();
  return call;
}
const ask = helper();
let askFlood;

const state = { tab: "place", need: "emergency", share: 2, seed: 1, hand: [], place: null, target: null, county: "37021",
  level: 100, bridges: false, lost: "emergency" };
const map = new RoadMap($("roads"), $("marks"));
let counties = [], nation = null, flood = null, ready = false;
const countyOf = (id) => counties.find((c) => c[0] === id);

/** The controls are off until the first answer is up. */
let opened = false;
function openControls() {
  if (opened) return;
  opened = true;
  for (const part of document.querySelectorAll("fieldset, .views button")) part.disabled = false;
}

function fail() {
  openControls();
  $("answer").classList.remove("busy");
  say("The road map didn't load.", "Reload the page to try again. It needs a browser from 2023 or later.");
}

/* The address holds the choices, never a place someone picked. */
function readAddress() {
  const q = new URLSearchParams(location.hash.slice(1));
  const pick = (key, allowed) => { if (allowed.includes(q.get(key))) state[key] = q.get(key); };
  const count = (key, low, high, step) => { const v = Number(q.get(key)); if (q.has(key) && v >= low && v <= high) state[key] = Math.round(v / step) * step; };
  pick("tab", ["place", "county", "flood"]);
  pick("need", Object.keys(CAN)); pick("lost", Object.keys(CAN));
  count("share", 0, 20, 1); count("seed", 1, 1e6, 1); count("level", 10, 100, 10);
  if (q.has("bridges")) state.bridges = q.get("bridges") === "flood";
  if (countyOf(q.get("county"))) state.county = q.get("county");
}
function writeAddress() {
  const q = new URLSearchParams({ tab: state.tab });
  if (state.tab === "flood") { q.set("level", state.level); q.set("bridges", state.bridges ? "flood" : "open"); q.set("lost", state.lost); }
  else {
    if (state.need !== "destination") q.set("need", state.need);
    q.set("share", state.share); q.set("seed", state.seed);
    if (state.tab === "county") q.set("county", state.county);
  }
  history.replaceState(null, "", `#${q}`);
}

/* Controls */
function showControls() {
  document.querySelector("main").dataset.tab = state.tab;
  for (const tab of document.querySelectorAll("[role=tab]")) {
    const on = tab.dataset.tab === state.tab;
    tab.setAttribute("aria-selected", on); tab.tabIndex = on ? 0 : -1;
    if (on) $("work").setAttribute("aria-labelledby", tab.id);
  }
  document.querySelector(`input[name=need][value=${state.need}]`).checked = true;
  $("going").hidden = state.need !== "destination";
  $("share").value = state.share; $("share-text").textContent = `${state.share}%`;
  $("share").setAttribute("aria-valuetext", `${state.share} percent of roads`);
  $("again").disabled = !state.share; $("many").disabled = !state.share || !whole;
  $("level").value = state.level; $("level-text").textContent = `${state.level}%`;
  $("level").setAttribute("aria-valuetext", `${state.level} percent of the worst case`);
  $("bridges").checked = state.bridges;
  if (state.place?.road) $("pin-at").textContent = `Pin A is closest to ${state.place.road}. Drag it to the exact spot.`;
  $("undo").hidden = !state.hand.length;
  $("undo").textContent = closedByHand() === 1 ? "Reopen it" : "Reopen all";
}

/* Roads closed by hand are kept by tile, so they stay closed when more of the map loads. */
const roadId = (r) => { const t = map.map.tiles.findLast((x) => x.road <= r); return `${t.key}:${r - t.road}`; };
function roadNumbers() {
  const start = new Map(map.map.tiles.map((t) => [t.key, t.road]));
  return state.hand.map((id) => { const [key, r] = id.split(":"); return start.has(key) ? start.get(key) + Number(r) : -1; }).filter((r) => r >= 0);
}
/** Closed roads the way people count them: by name. The map cuts one road into many stretches. */
const closedByHand = () => (map.map?.tiles ? new Set(roadNumbers().map((r) => map.map.names[map.map.name[r]] || r)).size : 0);

const scene = () => ({ cause: state.share ? "random" : "nothing", share: state.share / 100, seed: state.seed, hand: roadNumbers() });
const question = () => ({ need: state.need, county: state.tab === "county" ? state.county : null, place: state.place?.spot,
  where: state.place && { lat: state.place.lat, lon: state.place.lon }, target: state.target?.spot, far: state.place?.far });

function cause() {
  const count = closedByHand(), mine = count === 1 ? "road you closed" : count ? `${number(count)} roads you closed` : "";
  if (state.share) return `With ${state.share}% of roads failing at random${mine ? `, and the ${mine}` : ""}`;
  return mine ? `With the ${mine}` : "On a normal day";
}
const normalDay = () => cause() === "On a normal day";

/* Loading the roads around a place or a county, nearest first */
let loading = 0, wanted = "", began = 0;       // the newest request, what it was for, and when
let here = false, whole = false, settled = false;  // some of its roads are here, all of them are, the answer is showing
const slow = () => performance.now() - began > 400;
function area() {
  const c = state.tab === "county" && countyOf(state.county);
  const pins = [...(state.tab === "place" ? [state.place] : []), ...(state.need === "destination" && state.target ? [state.target] : [])];
  return { pins: pins.map((p) => ({ lat: p.lat, lon: p.lon })), box: c ? c[3] : null };
}
async function bring(input, key) {
  const mine = ++loading, current = () => mine === loading;
  wanted = key; began = performance.now(); here = whole = settled = false;
  const busy = () => current() && !settled && state.tab !== "flood";
  $("answer").classList.add("busy");
  const wait = setTimeout(() => { if (busy()) say(LOADING); }, 400);
  try {
    const got = await ask("load", input, ({ progress, part }) => {
      if (part) { nation = part; if (current()) { here = true; answer(); } }
      else if (busy() && slow()) say(LOADING, `${Math.round(100 * progress)}%`);
    });
    if (got.map) nation = got;                 // the worker answers from this map now, whoever asked for it
    if (!current()) return;
    here = whole = true;
    await answer();
    const now = nation;
    if (!now.counties.length) { now.counties = await ask("outlines", { box: now.box }); if (map.data === now) { map.counties = now.counties; map.draw(); } }
  } catch (error) {
    if (!current()) return;
    wanted = "";                               // try again at the next question
    if (!busy()) return console.error(error);
    if (error.message === "too far") bare("That needs too much of the road map for this page.", "Pick a destination closer by. In code you can use any distance.");
    else if (error.message === "no roads") bare("There are no roads here.", "Pick another place.");
    else { console.error(error); fail(); }
    $("answer").classList.remove("busy");
  } finally { clearTimeout(wait); }
}

/** Put a pin on the nearest road. */
function snap(pin) {
  const hit = map.nearest(pin.lon, pin.lat, { meters: 5000, usable: true });
  if (!hit) return { ...pin, spot: null, road: "no mapped road" };
  return { ...pin, spot: hit.spot, far: hit.meters, road: roadName(map.map.road[hit.segment]) };
}

/* Answers */
let running = false, again = false, fresh = false, seek = false, held = null;
async function update({ frame: refit = false } = {}) {
  showControls();
  if (!ready) return;                          // the page asks its first question once it has started
  if (!counties.length && state.tab !== "flood") return fail();  // the flood has its own map
  writeAddress(); python();
  fresh ||= refit;
  if (state.tab === "flood") return showFlood();
  const input = area(), key = JSON.stringify(input);
  return key === wanted ? answer() : bring(input, key);
}

/** Answer the question as soon as the roads that are here can settle it. */
async function answer() {
  if (running) { again = true; return; }
  running = true;
  $("answer").classList.add("busy");
  try {
    do {
      again = false;
      if (!here || state.tab === "flood") break;
      if (map.data !== nation) map.use(nation);
      for (const key of ["place", "target"]) if (state[key]) state[key] = snap(state[key]);
      showControls();
      if (fresh) { fresh = false; seek = true; frame(); }
      if (state.need === "destination" && !state.target) { bare(); continue; }
      if (!whole && pins().some((p) => !p.spot)) { hold(); continue; }
      if (state.need === "destination" && !state.target.spot) { bare(); continue; }
      if (state.tab === "place" && !state.place.spot) { bare(`There's no mapped road near ${state.place.name}.`, "Drag the pin closer to a road."); continue; }
      const q = question(), result = await ask("ask", { scene: scene(), question: q, version: nation.version });
      if (again || state.tab === "flood" || result.stale) continue;  // a stale answer means a larger map is on its way
      if (!result.sure) { hold(result.closed); continue; }
      show(result, q); settled = true; openControls();
      if (seek) { seek = false; if (state.tab === "place") showRoute(); }
    } while (again);
  } catch (error) { console.error(error); settled = true; fail(); }
  if (settled && state.tab !== "flood") $("answer").classList.remove("busy");
  running = false;
}

/** Show the roads that are here while the rest load. */
function hold(closed) {
  settled = false;
  if (closed) map.closed = closed;
  map.marks = { pins: pins(), county: state.tab === "county" ? state.county : "" };
  if (slow() && $("says").textContent !== LOADING) say(LOADING);
  legend(); map.draw();
}

/** The map with nothing answered yet. */
function bare(main = "Pick a destination.", more = "Search for a town or ZIP code, or tap the map.") {
  say(main, more); settled = true; openControls();
  if (map.map) map.marks = { pins: pins(), county: state.tab === "county" ? state.county : "" };
  $("table").replaceChildren(); legend(); map.draw();
}

const row = (cells) => { const tr = document.createElement("tr"); cells.forEach((text, i) => { const cell = document.createElement(i ? "td" : "th"); if (!i) cell.scope = "row"; cell.textContent = text; tr.append(cell); }); return tr; };
function table(caption, head, rows) {
  const top = document.createElement("thead"), body = document.createElement("tbody"), tr = document.createElement("tr");
  for (const h of head) { const th = document.createElement("th"); th.scope = "col"; th.textContent = h; tr.append(th); }
  top.append(tr); body.append(...rows.map(row));
  const c = document.createElement("caption"); c.textContent = caption;
  $("table").replaceChildren(c, top, body);
}
const say = (main, more = "") => { for (const [id, text] of [["says", main], ["also", more]]) if ($(id).textContent !== text) $(id).textContent = text; };
const AS = ["", "Normal day", "Now"], LOADING = "Loading the roads…";

const pins = () => [...(state.tab === "place" && state.place ? [{ ...state.place, letter: "A", key: "place" }] : []),
  ...(state.need === "destination" && state.target && state.tab !== "flood" ? [{ ...state.target, letter: "B", key: "target" }] : [])]
  .map((p) => (held?.key === p.key ? held : p));  // a pin someone is dragging stays in hand

function show(result, q) {
  map.closed = result.closed;
  const m = (map.marks = { pins: pins(), county: q.county ?? "" }), when = cause();
  if (PIN[q.need]) m.service = q.need, m.services = nation.places[q.need].map(([, lat, lon]) => [lon, lat]);
  if (q.county) group(result.group, when, m);
  else if (q.need === "community") neighbors(result, when);
  else if (q.need === "destination") trip(result, when, m);
  else place(result, when, m);
  legend(); map.draw();
}

const dots = (list, people) => list.map((p) => ({ lat: people[p.i][0], lon: people[p.i][1], count: people[p.i][2], cut: p.cut })).sort((a, b) => a.cut - b.cut);

function group(r, when, m) {
  const name = countyOf(state.county)[1], people = number(r.people), draw = state.share ? " This is one random draw." : "";
  m.people = dots(r.places, nation.people);
  const all = countyOf(state.county)[4], others = all - r.people > 0.005 * all ? ` Another ${number(all - r.people)} people have no route even on a normal day.` : "";
  if (!r.people) return say(`Nobody in ${name} has a road to ${goal()} on this map, even on a normal day.`);
  if (state.need === "community") {
    if (normalDay()) say(`On a normal day, open roads join ${others ? "" : "all "}${people} people in ${name}.`, `Now close some roads.${others}`);
    else say(`${when}, ${number(r.cut)} of ${people} people in ${name} are cut off from the rest of the community. That's ${percent(r.cut, r.people)}.`, (draw + others).trim());
    return table(`People in ${name}.`, AS, [["Still joined to the community", people, `${number(r.people - r.cut)} (${percent(r.people - r.cut, r.people)})`], ["Cut off", "0", `${number(r.cut)} (${percent(r.cut, r.people)})`]]);
  }
  const near = r.within[30][0], usual = `${near === r.people ? "all" : near ? percent(near, r.people) : "none"} are within 30 minutes`;
  if (normalDay()) say(`On a normal day, ${percent(r.within[30][0], r.people)} of ${people} people in ${name} are within 30 minutes of ${goal()}.`, `Now close some roads.${others}`);
  else say(`${when}, ${r.cut ? `${reach(`${number(r.cut)} of ${people} people in ${name}`, "by road")}. That's ${percent(r.cut, r.people)}.` : `${reach(`all ${people} people in ${name}${others ? " who have a route" : ""}`, "by road", true)}.`}`,
    `On a normal day all of them have a route, and ${usual}.${draw}${others}`);
  table(`People in ${name}, by drive time to ${goal()}.`, AS, [15, 30, 60].map((l) => [`Within ${l} minutes`, ...r.within[l].map((n) => `${number(n)} (${percent(n, r.people)})`)])
    .concat([["Can still get there, but more than a minute slower", "0", `${number(r.longer)} (${percent(r.longer, r.people)})`], ["Cut off", "0", `${number(r.cut)} (${percent(r.cut, r.people)})`]]));
}

function neighbors({ before, now }, when) {
  const where = state.place.name, around = `within ${now.miles} miles`, share = percent(now.joined, now.people);
  if (!now.people) return say(`Nobody lives within ${now.miles} miles of ${where}.`);
  if (normalDay()) say(`On a normal day, ${where} is joined by road to ${percent(before.joined, before.people)} of the ${number(before.people)} people ${around}.`, "Now close some roads.");
  else if (!now.joined) say(`${when}, ${where} is cut off from all ${number(now.people)} people ${around}.`, outside().trim());
  else say(`${when}, ${where} is still joined by road to ${share} of the ${number(now.people)} people ${around}.`,
    now.joined < before.joined ? `It has lost its way to ${number(before.joined - now.joined)} of them.` : "That's the same as on a normal day.");
  table(`People ${around} of ${where}.`, AS, [["Joined by road", `${number(before.joined)} (${percent(before.joined, before.people)})`, `${number(now.joined)} (${share})`]]);
}

function place({ before, now }, when, m) {
  const what = goal(), names = nation.places[state.need], at = (r) => names[r.place][0], where = state.place.name;
  m.now = now?.segments;
  if (!now || (before && now.seconds - before.seconds > 45)) m.before = before?.segments;
  if (!before) say(`${where} has no route to ${what} on this map, even on a normal day.`, "The page loads the roads around your pin, so the nearest may be farther away.");
  else if (normalDay()) say(`On a normal day, ${where} is ${minutes(before.seconds)} from ${what}.`, `The nearest is ${at(before)}. Now close some roads.`);
  else if (!now) say(`${when}, ${reach(where, "by road")}.`, `On a normal day it's ${minutes(before.seconds)} from ${at(before)}.${outside()}`);
  else say(`${when}, ${reach(where, `in ${minutes(now.seconds)}`, true)}.`, slower(before.seconds, now.seconds) + (now.place !== before.place ? ` The nearest with an open road is ${at(now)}, instead of ${at(before)}.` : ` The nearest is ${at(now)}.`));
  table(`From ${where} to ${what}.`, AS, [["Drive time", before ? minutes(before.seconds) : "No route", now ? minutes(now.seconds) : "No route"], ["Nearest", before ? at(before) : "None", now ? at(now) : "None"]]);
}
/** Why somewhere is stranded, when it is the road right outside. */
const outside = () => { const p = pins().find((v) => map.closed[v.spot[0]] && v.spot[2] < 0); return p ? ` The road at pin ${p.letter} is one of those closed.` : ""; };
const slower = (a, b) => (b - a < 45 ? "That's about the same as on a normal day." : `That's ${minutes(b - a)} longer than on a normal day.`);

function trip({ before, now }, when, m) {
  const name = `${state.place.name} to ${state.target.name}`;
  m.now = now?.segments;
  if (!now || !before || now.seconds - before.seconds > 45) m.before = before?.segments;
  if (!before) say(`This map has no route from ${name}.`);
  else if (normalDay()) say(`On a normal day, ${name} takes ${minutes(before.seconds)}.`, "Now close some roads.");
  else if (!now) say(`${when}, there is no route from ${name}.`, `On a normal day it takes ${minutes(before.seconds)}.${outside()}`);
  else say(`${when}, ${name} takes ${minutes(now.seconds)}.`, slower(before.seconds, now.seconds));
  table(`${name}, by road.`, AS, [["Drive time", before ? minutes(before.seconds) : "No route", now ? minutes(now.seconds) : "No route"]]);
}

function legend() {
  const mark = { water: '<rect width="22" height="14" rx="3" fill="#2a83c9"/>', shut: '<path d="M1 7h20" stroke="#ff7a1a" stroke-width="4"/>',
    ok: '<circle cx="11" cy="7" r="5.500" fill="#6ee7a855" stroke="#a9f5cd" stroke-width="1.600"/>',
    cut: '<circle cx="11" cy="7" r="6.500" fill="#ffc83d"/><path d="m8 4 6 6m0-6-6 6" stroke="#1b1200" stroke-width="1.800"/>',
    now: '<path d="M1 7h20" stroke="#6ee7a8" stroke-width="5"/>', before: '<path d="M2 7h20" stroke="#fff" stroke-width="5" stroke-dasharray="2 5" stroke-linecap="round"/>' };
  const { marks: m } = map, items = [], wet = state.tab === "flood";
  if (wet) items.push(["water", "Mapped flood zone"]);
  if (wet || !normalDay()) items.push(["shut", "Closed road"]);
  if (m.people) items.push(["ok", "Can still get there"], ["cut", "Cut off (larger means more people)"]);
  if (m.services) items.push(["place", PIN[m.service]]);
  if (m.now) items.push(["now", "Route now"]);
  if (m.before) items.push(["before", "Route on a normal day"]);
  $("legend").replaceChildren(...items.map(([key, text]) => {
    const li = document.createElement("li"), icon = document.createElement("template");
    icon.innerHTML = key === "place" ? iconSvg(m.service) : `<svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true">${mark[key]}</svg>`;
    li.append(icon.content, text); return li;
  }));
}

/* The flood */
const STEPS = 24, LONG = 9000;
const NEEDS = Object.keys(TITLE);
let film = null;  // the flood being shown: its steps, and how far along it is

for (const need of NEEDS) {
  const b = document.createElement("button"), name = document.createElement("span"), part = document.createElement("b"), bar = document.createElement("i"), count = document.createElement("small");
  b.type = "button"; b.id = `lost-${need}`; name.textContent = TITLE[need]; bar.ariaHidden = "true";
  b.append(name, part, bar, count);
  b.onclick = () => { state.lost = need; writeAddress(); python(); if (film) drawFlood(); };
  $("bars").append(b);
}

async function showFlood() {
  $("answer").classList.add("busy");
  try {
    if (!flood) {
      say("Loading the flood map…");
      askFlood ??= helper();
      flood = await (showFlood.once ??= askFlood("openFlood"));
    }
    if (state.tab !== "flood") return;
    if (map.data !== flood) { map.use(flood); map.whole(flood.counties); }
    const key = `${state.level} ${state.bridges}`;
    if (film?.key !== key) await prepare(key); else drawFlood();
  } catch (error) { console.error(error); fail(); }
  $("answer").classList.remove("busy");
}

/** Work out every step of a flood, and show it dry until someone starts it. */
async function prepare(key) {
  const mine = (film = { key, steps: [], at: 0, playing: false });
  drawFlood();
  await askFlood("flood", { level: state.level / 100, bridges: state.bridges ? "all" : "open", steps: STEPS },
    ({ step }) => { if (mine === film) { mine.steps.push(step); if (mine.steps.length === 1) drawFlood(); } });
}

function drawFlood() {
  if (state.tab !== "flood" || !flood || map.data !== flood) return;
  for (const button of [$("play"), ...$("bars").querySelectorAll("button")]) button.disabled = !film.steps.length;
  if (film.steps.length) openControls();
  const { steps, at } = film, now = Math.min(at * STEPS, Math.max(0, steps.length - 1)), low = Math.floor(now), on = film.playing ? now : low, high = Math.min(low + 1, steps.length - 1);
  // The same rule the worker uses: a road closes when the flood passes its luck.
  const { luck, road, chance } = flood.map, odds = chance[state.bridges ? 1 : 0], level = (state.level / 100) * at;
  for (let i = 0; i < map.closed.length; i++) map.closed[i] = luck[road[i]] < odds[i] * level ? 1 : 0;
  map.wet = at === 0 ? 0 : (0.25 + 0.75 * at) * (0.4 + 0.6 * state.level / 100);
  const m = (map.marks = { county: "" });
  if (steps.length) {
    const mine = steps[low][state.lost], cut = new Set(mine.who);
    m.people = dots(steps[0][state.lost].known.map((i) => ({ i, cut: cut.has(i) })), flood.people);
    if (PIN[state.lost]) m.service = state.lost, m.services = flood.places[state.lost].map(([, lat, lon]) => [lon, lat]);
    for (const need of NEEDS) {
      const a = steps[low][need], b = steps[high][need], n = a.cut + (b.cut - a.cut) * (on - low), button = $(`lost-${need}`);
      button.querySelector("b").textContent = percent(n, a.people);
      button.querySelector("i").style.setProperty("--part", n / a.people);
      button.querySelector("small").textContent = `${number(n)} people`;
      button.setAttribute("aria-pressed", need === state.lost);
    }
  }
  $("play").textContent = film.playing ? "Pause" : at === 0 ? "Start the flood" : at < 1 ? "Keep going" : "Play it again";
  if (!film.playing && steps.length) tellFlood(steps[at === 1 ? steps.length - 1 : low]);
  legend(); map.draw();
}

function tellFlood(step) {
  const r = step[state.lost], all = number(r.people), need = state.lost;
  const lose = need === "community" ? `${number(r.cut)} of ${all} people are cut off from the rest of the community`
    : COMES[need] ? `${COMES[need]} can't reach ${number(r.cut)} of ${all} people by road` : `${number(r.cut)} of ${all} people can't reach ${CAN[need]} by road`;
  const near = need !== "community" && film.steps[0][need].near;  // people within 30 minutes on a normal day
  if (film.at === 0) say(near ? `On a normal day, ${percent(near, r.people)} of people in western North Carolina are within 30 minutes of ${CAN[need]}.` : "On a normal day, every road is open.",
    "Start the flood and watch who gets cut off across eight counties.");
  else {
    const usual = state.level === 100 && film.at === 1 && flood.average[need];
    say(`${film.at < 1 ? "At this point in the flood" : "In this simulated flood"}, ${lose}. That's ${percent(r.cut, r.people)}.`,
      [usual && `Across 200 simulated floods, the average is ${Math.round(100 * usual[state.bridges ? 1 : 0])}%.`,
        near && `On a normal day, ${percent(near, r.people)} are within 30 minutes.`].filter(Boolean).join(" "));
  }
  table("People cut off in the eight counties.", ["", "Before", "Now"], NEEDS.map((k) => [TITLE[k], "0", `${number(step[k].cut)} (${percent(step[k].cut, step[k].people)})`]));
}

$("play").onclick = () => {
  if (!film || !flood) return;
  if (film.playing) { film.playing = false; return drawFlood(); }
  if (film.at === 1) film.at = 0;
  film.playing = true;
  if (matchMedia("(max-width: 899px)").matches) $("map").scrollIntoView({ behavior: still.matches ? "auto" : "smooth" });
  const mine = film;
  let last = performance.now();
  say(`The water is rising.`, "The bars show who gets cut off.");
  const tick = (now) => {
    if (mine !== film || !mine.playing || state.tab !== "flood") { mine.playing = false; return; }
    const next = still.matches ? 1 : Math.min(1, mine.at + Math.max(0, Math.min(250, now - last)) / LONG);  // a frame can be stamped before the click
    last = now;
    if (Math.floor(next * STEPS) < mine.steps.length) mine.at = next;  // otherwise wait for the next step
    if (mine.at === 1) mine.playing = false;
    drawFlood();
    if (mine.playing) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
$("level").oninput = () => { state.level = Number($("level").value); update(); };
$("bridges").onchange = () => { state.bridges = $("bridges").checked; update(); };

/* The same thing in code */
function python() {
  const wet = state.tab === "flood", key = wet ? state.lost : state.need, c = state.tab === "county" && countyOf(state.county);
  const service = { community: "hospital", destination: "hospital", emergency: "hospital" }[key] ?? key;
  const box = wet ? [-83.3, 35.3, -83.1, 35.45] : c ? [c[3][0] - 0.2, c[3][1] - 0.2, c[3][2] + 0.2, c[3][3] + 0.2]
    : state.place ? [-0.3, -0.2, 0.3, 0.2].map((d, i) => Math.round(10 * (i % 2 ? state.place.lat : state.place.lon)) / 10 + d) : [-83.3, 35.3, -83.1, 35.45];
  $("python").textContent = `from gravel import services
from gravel.datasets import ${wet ? "nfhl, " : ""}osm
from gravel.services import us

area = (${box.map((v) => v.toFixed(2)).join(", ")})   # west, south, east, north
roads = osm.load("my_area.osm.pbf")     # cut from a download.geofabrik.de file
places = us.facilities(area, services="${service}")
people = us.population(area)
${wet ? "zones, _ = nfhl.fetch(area)             # FEMA's flood zones; keep the area small\nchance = nfhl.edge_probabilities(roads, zones)\n" : `chance = [${(state.share || 2) / 100}] * roads.edge_count  # every road at the same risk\n`}
result = services.access(roads, places, people, edge_probabilities=chance, runs=100)
print(result.summary())`;
}

/* Many random draws */
$("many").onclick = async () => {
  if (running || !whole) return;
  if (state.need === "destination" && !state.target?.spot) return;
  running = true; $("many").disabled = true;
  const q = question(), draws = 50, when = `Over ${draws} random draws with ${state.share}% of roads failing`;
  const { shares, base } = await ask("many", { scene: scene(), question: q, draws }, ({ progress }) => { $("many").textContent = `${Math.round(100 * progress)}%`; }).catch(() => ({ shares: [] }));
  running = false; $("many").disabled = false; $("many").textContent = "Average 50 draws";
  if (again) return void update();
  if (!shares.length || state.tab === "flood") return;
  if (base) {
    const mean = shares.reduce((a, b) => a + b, 0) / draws, sorted = [...shares].sort((a, b) => a - b);
    const who = q.county ? `people in ${countyOf(q.county)[1]}` : `the people nearby`;
    say(`${when}, ${percent(mean, base)} of ${who} are cut off on average.`, `The middle 80% of draws run from ${percent(sorted[5], base)} to ${percent(sorted[44], base)}. The map shows one draw.`);
  } else {
    const got = shares.filter((v) => v !== null).sort((a, b) => a - b), cut = draws - got.length;
    say(cut ? `${when}, ${state.place.name} is cut off from ${goal()} in ${cut}.` : `${when}, ${state.place.name} always has a route to ${goal()}.`, got.length ? `When there is a route, the typical time is ${minutes(got[got.length >> 1])}. The map shows one draw.` : "");
  }
};

/* Choices */
const set = (change, options) => { Object.assign(state, change); update(options); };
const tabs = [...document.querySelectorAll("[role=tab]")];
tabs.forEach((tab, i) => {
  tab.onclick = () => { if (ready) set({ tab: tab.dataset.tab }, { frame: true }); };
  tab.onkeydown = (e) => {
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault(); const next = tabs[(to + tabs.length) % tabs.length]; next.focus(); next.click();
  };
});
for (const input of document.querySelectorAll("input[name=need]")) input.onchange = () => set({ need: input.value }, { frame: input.value === "destination" && Boolean(state.target) });
$("share").oninput = () => set({ share: Number($("share").value) });
$("again").onclick = () => set({ seed: state.seed + 1 });
$("choices").onsubmit = (e) => e.preventDefault();

/** A box that offers matches while someone types. */
function search(id, find, pick, chosen) {
  const input = $(id), list = $(`${id}-list`);
  let found = [], on = -1, turn = 0;
  const close = () => { list.hidden = true; input.setAttribute("aria-expanded", false); input.removeAttribute("aria-activedescendant"); on = -1; };
  const light = (k) => {
    on = k;
    [...list.children].forEach((li, i) => li.setAttribute("aria-selected", i === k));
    if (k >= 0) input.setAttribute("aria-activedescendant", `${id}-${k}`); else input.removeAttribute("aria-activedescendant");
  };
  const take = (k) => { const got = found[k]; close(); if (got) { input.value = got.name; pick(got); } };
  input.onfocus = () => input.select();
  input.oninput = async () => {
    const mine = ++turn, words = input.value.trim();
    if (!words) return close();
    found = await find(words);
    if (mine !== turn || document.activeElement !== input) return;
    list.replaceChildren(...(found.length ? found : [{ name: "No match. Try a nearby town or a ZIP code." }]).map((f, i) => {
      const li = document.createElement("li"); li.id = `${id}-${i}`; li.setAttribute("role", "option"); li.textContent = f.name;
      li.onpointerdown = (e) => { e.preventDefault(); take(i); }; return li;
    }));
    list.hidden = false; input.setAttribute("aria-expanded", true); light(found.length ? 0 : -1);
  };
  input.onkeydown = (e) => {
    if (e.key === "Escape") return close();
    if (e.key === "Enter") { e.preventDefault(); if (!list.hidden) take(Math.max(0, on)); return; }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && !list.hidden && found.length) { e.preventDefault(); light((on + step + found.length) % found.length); }
  };
  input.onblur = () => { close(); input.value = chosen(); };
}
const towns = async (words) => {
  const spot = words.match(/^(-?\d+\.\d+)[,\s]+(-?\d+\.\d+)$/);  // latitude, longitude
  return spot ? [{ name: words, lat: Number(spot[1]), lon: Number(spot[2]) }] : ask("find", { words });
};
/** What the box says: the name someone picked, or where they put the pin. */
const typed = (pin) => (!pin ? "" : pin.key ? `${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}` : pin.name);
search("place", towns, (t) => set({ place: { ...t } }, { frame: true }), () => typed(state.place));
search("target", towns, (t) => set({ target: { ...t } }, { frame: true }), () => typed(state.target));
search("county", async (words) => {
  const want = words.toLowerCase().replace(/[^a-z0-9 ]/g, ""), plain = (c) => `${c[1]} ${c[2]}`.toLowerCase().replace(/[^a-z0-9 ]/g, "");
  const short = (c) => plain(c).replace(/ (county|parish|borough|city|census area|municipality) (?=..$)/, " ");
  return counties.filter((c) => plain(c).startsWith(want) || short(c).startsWith(want)).slice(0, 8).map((c) => ({ name: `${c[1]}, ${c[2]}`, id: c[0] }));
}, (c) => set({ county: c.id, target: state.need === "destination" ? null : state.target }, { frame: true }), () => { const c = countyOf(state.county); return `${c[1]}, ${c[2]}`; });

/** Zoom out if a route leaves the map. */
function showRoute() {
  const { first, x, y } = map.map, box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const i of [...(map.marks.now ?? []), ...(map.marks.before ?? [])]) for (let k = first[i]; k < first[i + 1]; k++) {
    box[0] = Math.min(box[0], x[k]); box[1] = Math.min(box[1], y[k]); box[2] = Math.max(box[2], x[k]); box[3] = Math.max(box[3], y[k]);
  }
  const [west, south, east, north] = map.bounds();
  if (box[0] < west || box[1] < south || box[2] > east || box[3] > north) map.fit(...box, 50);
}

/** Bring the question's places into view. */
function frame() {
  if (state.tab === "county") return map.fit(...countyOf(state.county)[3], 20);
  const all = pins(), x = all.map((p) => p.lon), y = all.map((p) => p.lat), room = all.length > 1 ? 0.03 : 0.07;
  map.fit(Math.min(...x) - room, Math.min(...y) - room, Math.max(...x) + room, Math.max(...y) + room, 30);
}

/* Closing roads by hand */
let toastTimer;
const toast = (text) => { $("toast").textContent = text; clearTimeout(toastTimer); toastTimer = setTimeout(() => { if (!closing()) $("toast").textContent = ""; }, 4000); };
const closing = () => state.tab !== "flood" && $("hand").getAttribute("aria-pressed") === "true";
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
  if (!map.map) return;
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
  set({ hand: [...new Set([...state.hand, ...[...found].map(roadId)])] });
};

/* Taps, drags and keys */
function tap(px, py) {
  if (state.tab === "flood" || !map.map) return;
  const [lon, lat] = map.at(px, py), scale = 111320 / map.view.z;
  if (closing()) {
    const hit = map.nearest(lon, lat, { meters: 22 * scale, seen: true });
    if (!hit) return toast("There's no road there. Zoom in to see small ones.");
    const r = map.map.road[hit.segment], id = roadId(r), had = state.hand.includes(id);
    if (!had && map.closed[hit.segment]) return toast(`${capital(roadName(r))} is already closed.`);
    toast(`${had ? "Reopened" : "Closed"} ${roadName(r)}.`);
    return set({ hand: had ? state.hand.filter((v) => v !== id) : [...state.hand, id] });
  }
  if (state.need === "destination") drop("target", lon, lat);
  else if (state.tab === "place") drop("place", lon, lat);
}

function drop(key, lon, lat) {
  const pin = snap({ lon, lat, key, name: key === "place" ? "your pin" : "pin B" });
  if (pin.far > 500) toast(`The nearest mapped road is ${(pin.far / 1609.34).toFixed(1)} miles from there.`);
  $(key).value = typed(pin);
  set({ [key]: pin });
}

const pad = $("marks"), touches = new Map();
let moved = 0, spread = 0;
const inside = (e) => { const r = pad.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
const pinAt = (px, py) => (map.marks.pins ?? []).findLast((p) => { const [a, b] = map.px(p.lon, p.lat); return Math.abs(px - a) < 24 && py > b - 46 && py < b + 12; });
pad.onpointerdown = (e) => {
  if (!map.map || !opened) return;
  pad.setPointerCapture(e.pointerId); touches.set(e.pointerId, inside(e));
  if (touches.size === 1) { moved = 0; held = closing() ? null : pinAt(...inside(e)) ?? null; } else { moved = 99; held = null; }
  spread = 0;
};
pad.onpointermove = (e) => {
  const last = touches.get(e.pointerId);
  if (!last) { if (map.map && !closing()) pad.style.cursor = pinAt(...inside(e)) ? "move" : ""; return; }
  const here = inside(e); touches.set(e.pointerId, here);
  if (touches.size === 1) {
    moved += Math.hypot(here[0] - last[0], here[1] - last[1]);
    if (moved <= 6) return;
    if (!held) return map.move(here[0] - last[0], here[1] - last[1]);
    const [a, b] = map.px(held.lon, held.lat);
    [held.lon, held.lat] = map.at(a + here[0] - last[0], b + here[1] - last[1]);
    return map.draw();
  }
  const [p, q] = [...touches.values()], wide = Math.hypot(p[0] - q[0], p[1] - q[1]);
  if (spread) map.zoom(wide / spread, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  spread = wide;
};
pad.onpointerup = (e) => {
  const was = touches.delete(e.pointerId), pin = held; spread = 0; held = null;
  if (!was || touches.size) return;
  if (moved <= 6) { if (!pin) tap(...inside(e)); } else if (pin) drop(pin.key, pin.lon, pin.lat);
};
pad.onpointercancel = (e) => { touches.delete(e.pointerId); spread = 0; held = null; update(); };
pad.addEventListener("wheel", (e) => { if (!map.map) return; e.preventDefault(); map.zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 180), ...inside(e)); }, { passive: false });
pad.onkeydown = (e) => {
  const step = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
  if (!map.map || e.metaKey || e.ctrlKey || e.altKey) return;
  if (step) map.move(...step); else if (e.key === "+" || e.key === "=") map.zoom(1.4); else if (e.key === "-") map.zoom(1 / 1.4); else return;
  e.preventDefault();
};
$("in").onclick = () => map.map && map.zoom(1.6); $("out").onclick = () => map.map && map.zoom(1 / 1.6);
$("whole").onclick = () => { if (map.map) { if (state.tab === "flood") map.whole(flood.counties); else frame(); } };

/* Start */
try {
  readAddress(); showControls();
  try { ({ counties } = await ask("start")); } catch (error) { console.error(error); }
  readAddress();
  state.place = { name: "Asheville, NC", lat: 35.5946, lon: -82.5540 }; $("place").value = state.place.name;
  const named = () => { const c = countyOf(state.county); $("county").value = c ? `${c[1]}, ${c[2]}` : ""; };
  named(); ready = true;
  addEventListener("hashchange", () => { readAddress(); named(); update({ frame: true }); });
  await update({ frame: true });
  document.documentElement.dataset.ready = "yes";
} catch (error) { console.error(error); fail(); }
