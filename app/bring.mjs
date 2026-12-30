// Copies the chats made in Vanta on the Mac to this PC, through the Mac's Open Terminal. The Mac's own files are only read.
// The copies get the PC's paths, so their pictures show and the chats can go on here.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export function makeBring({ data, work, sessions, itemsFrom, fetchMac, settings, saveSettings, closeChat, putAway, tell, log }) {
  const LIST = path.join(data, "brought.json"), INTO = path.join(work, "from-mac"); // own folder, so nothing here gets replaced
  const brought = () => { try { return JSON.parse(fs.readFileSync(LIST, "utf8")); } catch { return { chats: {} }; } };
  const keep = (b) => { fs.writeFileSync(LIST + ".part", JSON.stringify(b, null, 2)); fs.renameSync(LIST + ".part", LIST); };
  const list = async (directory) => { const r = await fetchMac("/files/list", { directory }); return r.ok ? (await r.json()).entries : null; };
  const text = async (p) => { const r = await fetchMac("/files/view", { path: p }); if (!r.ok) throw new Error(`Couldn't read ${path.posix.basename(p)} on the Mac.`); return r.text(); };
  let state = { state: "idle" };
  const say = (s) => { state = s; tell({ type: "bring", ...s }); };

  /** Every text in a value, changed by f. */
  const each = (v, f) => typeof v === "string" ? f(v) : Array.isArray(v) ? v.map((x) => each(x, f)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "data" && typeof x === "string" && x.length > 2000 ? x : each(x, f)])) : v;

  async function look() {
    const cwd = (await (await fetchMac("/files/cwd")).json()).cwd || "";
    const home = process.env.VANTA_MAC_HOME || /^\/Users\/[^/]+/.exec(cwd)?.[0]; if (!home) throw new Error("Couldn't find your home folder on the Mac.");
    const from = `${home}/pi-workspace`, folder = `${home}/.pi/agent/sessions/--${from.slice(1).replace(/[/:]/g, "-")}--`;
    const files = (await list(folder))?.filter((e) => e.name.endsWith(".jsonl")) || [], done = brought().chats;
    const here = new Set((fs.existsSync(sessions) ? fs.readdirSync(sessions) : [])), chats = [], media = new Map(), dirs = new Map();
    const change = (s) => s.replaceAll(from + "/", INTO + path.sep).replaceAll("~/pi-workspace/", INTO + path.sep);
    for (const f of files) {
      const entries = (await text(`${folder}/${f.name}`)).split("\n").filter((l) => l.trim()).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      const head = entries.find((e) => e.type === "session"); if (!head || done[head.id] || here.has(f.name)) continue;
      const next = entries.map((e) => e === head ? { ...e, cwd: work } : each(e, change));
      const items = itemsFrom(next.filter((e) => e.type !== "session")); if (!items.some((i) => i.who === "me")) continue;
      for (const p of items.flatMap((i) => [...(i.files || []), ...(i.photos || []), i.from]).filter(Boolean)) {
        // Older chats can name a file from pi's own folder without the full path. Those land in work itself.
        const rel = path.relative(p.startsWith(INTO + path.sep) ? INTO : work, p); if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
        media.set(p, `${from}/${rel.split(path.sep).join("/")}`);
      }
      chats.push({ id: head.id, name: f.name, text: next.map((e) => JSON.stringify(e)).join("\n") + "\n" });
    }
    let bytes = 0, missing = 0; const get = [];
    for (const [to, mac] of media) {
      const dir = path.posix.dirname(mac); if (!dirs.has(dir)) dirs.set(dir, new Map((await list(dir) || []).map((e) => [e.name, e.size || 0])));
      const size = dirs.get(dir).get(path.posix.basename(mac));
      if (fs.existsSync(to)) continue; if (size === undefined) { missing++; continue; }
      bytes += size; get.push({ to, mac });
    }
    return { home, chats, get, bytes, missing };
  }
  const count = (l) => ({ chats: l.chats.length, files: l.get.length, bytes: l.bytes, missing: l.missing });

  async function run() {
    if (state.state === "busy") return; say({ state: "busy", done: 0, all: 0 });
    try {
      const l = await look(), all = l.get.length; let done = 0, lost = 0;
      // Pictures first, so a chat never shows up before its pictures.
      for (const g of l.get) {
        await fsp.mkdir(path.dirname(g.to), { recursive: true });
        const part = `${g.to}.part`, r = await fetchMac("/files/view", { path: g.mac }, 600000);
        if (r.ok && r.body) { await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(part)); await fsp.rename(part, g.to); } else lost++;
        say({ state: "busy", done: ++done, all });
      }
      const b = brought(), places = { ...settings().places };
      let mac = {}; try { mac = JSON.parse(await text(`${l.home}/.vanta/settings.json`)); } catch {}
      await fsp.mkdir(sessions, { recursive: true });
      for (const c of l.chats) { const to = path.join(sessions, c.name); await fsp.writeFile(to, c.text, { flag: "wx" }); b.chats[c.id] = c.name; (b.sizes ||= {})[c.id] = Buffer.byteLength(c.text); if (mac.places?.[c.id] === "pc") places[c.id] = "pc"; keep(b); }
      // Model settings come along too, but never replace ones already chosen here.
      saveSettings({ ...settings(), places, models: { ...mac.models, ...settings().models } });
      say({ state: "done", chats: l.chats.length, missing: l.missing + lost }); tell({ type: "chats" });
    } catch (e) { log("bringing chats:", e.message); say({ state: "failed", error: e.message }); }
  }
  /** Take the copies out again, into the "deleted" folder. Chats that went on here since then stay. */
  async function undo() {
    const b = brought(); let out = 0, stayed = 0;
    for (const [id, name] of Object.entries(b.chats)) {
      const f = path.join(sessions, name); if (!fs.existsSync(f)) { delete b.chats[id]; continue; }
      if (b.sizes?.[id] && b.sizes[id] !== fs.statSync(f).size) { stayed++; continue; }
      if (!(await closeChat(id))) { stayed++; continue; }
      await putAway(f); delete b.chats[id]; tell({ type: "gone", id }); out++;
    }
    keep(b); state = { state: "idle" }; tell({ type: "chats" }); return { out, stayed };
  }
  return { look: async () => state.state === "busy" ? { busy: true } : count(await look()), run, undo, state: () => ({ ...state, had: Object.keys(brought().chats).length }) };
}
