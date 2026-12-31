// Keeps the road map and answers questions about it, so the page never freezes.
import { Model } from "./model.js";

let model;

async function bytes(path, unzip) {
  const reply = await fetch(path);
  if (!reply.ok) throw new Error(`${path}: ${reply.status}`);
  const body = unzip ? reply.body.pipeThrough(new DecompressionStream("gzip")) : reply.body;
  return new Uint8Array(await new Response(body).arrayBuffer());
}

const jobs = {
  async load() {
    const [roads, wasm, area, zones] = await Promise.all([
      bytes("data/roads.gz", true), bytes("gravel.wasm"),
      fetch("data/area.json").then((r) => r.json()), bytes("data/zones.gz", true),
    ]);
    model = await Model.load(roads, wasm, area);
    const { a, b, kind, road, first, x, y, name, names, chance, county } = model.map;
    return { area, zones, map: { a, b, kind, road, first, x, y, name, names, chance: chance[1], county } };
  },

  /** One scene and one question. */
  ask({ scene, question }) {
    model.close(scene);
    const closed = model.closed.slice(), { ask, service } = question;
    if (ask === "everyone") return { closed, everyone: model.everyone(service) };
    if (ask === "county") return { closed, county: model.countyOut(question.county) };
    const find = () => (ask === "place" ? model.one(question.place, service) : model.trip(question.from, question.to));
    const now = find();
    model.close();
    return { closed, before: find(), now };
  },

  /** The same question over many random draws. */
  many({ scene, question, draws }) {
    const shares = [];
    let base = 0;
    for (let k = 0; k < draws; k++) {
      model.close({ ...scene, seed: 1000 + k });
      if (question.ask === "everyone") {
        const r = model.everyone(question.service);
        base = r.people;
        shares.push(r.cut);
      } else if (question.ask === "county") {
        const r = model.countyOut(question.county);
        base = r.people;
        shares.push(r.stuck);
      } else {
        const found = question.ask === "place" ? model.one(question.place, question.service)
          : model.trip(question.from, question.to);
        shares.push(found ? found.seconds : null);
      }
      if (k % 5 === 4) postMessage({ progress: (k + 1) / draws });
    }
    return { shares, base };
  },
};

onmessage = async ({ data: { id, job, input } }) => {
  try {
    postMessage({ id, result: await jobs[job](input ?? {}) });
  } catch (error) {
    postMessage({ id, error: String(error?.message ?? error) });
  }
};
