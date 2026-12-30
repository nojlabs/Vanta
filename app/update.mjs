// Updates. Vanta looks on its GitHub page for a newer version, and the person decides whether to install it.
// Only files signed with Vanta's own key are ever used, so getting into the GitHub page alone isn't enough to change anyone's Vanta.
// This file checks and downloads. start.mjs puts the files in place while Vanta is closed, and puts the old ones back if the new version doesn't start.
import fs from "node:fs";
import path from "node:path";
import { createHash, createPublicKey, sign, verify } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { BOX, MAC } from "../engine/host.mjs";

const MARK = "vanta-update\n", MOST = 20 * 1024 * 1024, SMALL = 64 * 1024;
export const load = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
export const keep = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + ".part", JSON.stringify(o)); fs.renameSync(f + ".part", f); };
const VERSION = /^\d{1,4}(\.\d{1,4}){1,2}$/;
/** Whether a is a later version than b. */
export function newer(a, b) {
  const [x, y] = [a, b].map((v) => VERSION.test(v) ? v.split(".").map(Number) : null); if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
/** Only Vanta's own files. Never "local", "parts" or "models", and nothing outside Vanta's folder. */
export const mayWrite = (n) => typeof n === "string" && n.length < 200 && (/^(app|engine|tools|installer|docs)(\/[\w-][\w .-]*)+$/.test(n) || /^[A-Za-z][\w .-]*\.(bat|md|json)$/.test(n) || n === "LICENSE") && !n.split("/").some((p) => /[ .]$/.test(p));
/** The parts an update can't bring along. When they differ, the installer has to run again. */
export const partsOf = (p) => [p?.node?.version, p?.swap?.version, p?.strata?.version].join("|");

export const seal = (about, key) => { const body = JSON.stringify(about); return JSON.stringify({ body, sig: sign(null, Buffer.from(MARK + body), key).toString("base64") }); };
/** What the signed note says, or an error when the signature isn't from Vanta's own key. */
export function open(text, keys) {
  let j, good = false; try { j = JSON.parse(text); } catch { throw new Error("The update note can't be read."); }
  if (typeof j?.body !== "string" || typeof j.sig !== "string") throw new Error("The update note can't be read.");
  for (const k of keys || []) try { good ||= verify(null, Buffer.from(MARK + j.body), createPublicKey({ key: Buffer.from(k, "base64"), format: "der", type: "spki" }), Buffer.from(j.sig, "base64")); } catch {}
  if (!good) throw new Error("This update isn't signed by the maker of Vanta, so it wasn't used.");
  const a = JSON.parse(j.body); if (!VERSION.test(a.version) || !/^[0-9a-f]{64}$/.test(a.sha256) || !(a.size > 0 && a.size <= MOST)) throw new Error("The update note can't be read.");
  return a;
}
/** Windows and Mac get the same update, but their big parts differ. Each one only looks at its own list. */
export const PARTS_FILE = MAC ? "mac-parts.json" : "parts.json";
/** The files of an update, by name. Everything is checked before anything is written. */
export function unpack(about, packed) {
  if (packed.length !== about.size || createHash("sha256").update(packed).digest("hex") !== about.sha256) throw new Error("The download isn't the file it should be, so it wasn't used.");
  const files = new Map(Object.entries(JSON.parse(gunzipSync(packed, { maxOutputLength: MOST * 4 }).toString("utf8"))).map(([n, d]) => [n, Buffer.from(d, "base64")]));
  for (const n of files.keys()) if (!mayWrite(n)) throw new Error("The update wants to change a file it may not touch, so it wasn't used.");
  let v; try { v = JSON.parse(files.get("app/version.json").toString("utf8")); } catch {}
  if (v?.version !== about.version || !files.has("app/server.mjs") || !files.has("app/start.mjs")) throw new Error("The update isn't complete, so it wasn't used.");
  return files;
}

async function get(url, most) {
  let r; try { r = await fetch(url, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(most > SMALL ? 180000 : 15000) }); } catch { throw new Error(`Can't reach GitHub. Check that this ${BOX} is online.`); }
  if (r.status === 404) return null; if (!r.ok) throw new Error(`GitHub answered with error ${r.status}. Try again later.`);
  const all = []; let n = 0; try { for await (const d of r.body) { n += d.length; if (n > most) break; all.push(d); } } catch { throw new Error("The connection stopped early. Try again."); }
  if (n > most) throw new Error("The update is bigger than it should be, so it wasn't used."); return Buffer.concat(all);
}

/** root: Vanta's folder. data: the personal folder. on(): whether it may look by itself. blocked(): why Vanta can't close now, or "". leave(): closes Vanta properly. */
export function makeUpdate({ root, data, port, on, blocked, leave, tell, log }) {
  const mine = load(path.join(root, "app", "version.json")), dir = path.join(data, "update"), file = (n) => path.join(dir, n);
  // A copy somebody works on (with git) isn't updated, and neither is one that wasn't started by start.mjs, because nothing would start it again.
  const able = !!(mine?.version && mine.keys?.length && mine.from && process.send && !fs.existsSync(path.join(root, ".git")));
  const big = () => partsOf(load(path.join(root, "installer", PARTS_FILE)));
  let next = null, raw = "", checked = 0, trouble = "", busy = null, going = false;
  const seen = () => load(file("seen.json")) || {}, last = () => load(file("last.json")), before = () => { const b = load(file("before/list.json")); return b?.to === mine?.version ? b.from : null; };
  const state = (here) => ({ version: mine?.version || null, able, here, next: next && { version: next.version, notes: next.notes, size: next.size, byHand: next.byHand }, quiet: !!next && seen().skip === next.version, checked, trouble, last: last(), before: able ? before() : null, page: mine?.page || null, going });
  function check() {
    return (busy ||= (async () => {
      try {
        const t = await get(`${mine.from}/update.json`, SMALL); trouble = ""; checked = Date.now(); if (!t) { next = null; return; }
        const a = open(t.toString("utf8"), mine.keys); if (!newer(a.version, mine.version)) { next = null; return; }
        raw = t.toString("utf8"); next = { ...a, notes: (Array.isArray(a.notes) ? a.notes : []).map((x) => String(x).slice(0, 300)).slice(0, 12), byHand: MAC ? !!a.macParts && a.macParts !== big() : a.parts !== big() };
      } catch (e) { trouble = e.message; log("updates:", e.message); } finally { busy = null; tell({ type: "update" }); }
    })());
  }
  function mayGo() { if (going) throw new Error("It's already updating."); const why = blocked(); if (why) throw new Error(why); }
  function restart(what) { going = true; tell({ type: "update" }); log(what === "back" ? "going back to the version before" : `updating to ${next.version}`); setTimeout(() => { process.send({ vanta: what }); leave(); }, 400); }
  async function go(version) {
    if (!next || next.version !== version) throw new Error("There's a different version now. Look at it first."); if (next.byHand) throw new Error("This one needs the installer. Download it from Vanta's page."); mayGo();
    const about = next, note = raw; going = true;
    try {
      const packed = await get(`${mine.from}/vanta-${about.version}.gz`, about.size); if (!packed) throw new Error("The update isn't there yet. Try again later.");
      const files = unpack(about, packed); let parts = null; try { parts = JSON.parse(files.get(`installer/${PARTS_FILE}`).toString("utf8")); } catch {}
      if (MAC && partsOf(parts) !== big()) { if (next) next.byHand = true; tell({ type: "update" }); throw new Error("This one needs the installer. Download it from Vanta's page."); } // the note may only speak about Windows
      going = false; mayGo(); // it can have got busy during the download
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file("next.gz"), packed); fs.writeFileSync(file("next.json"), note);
    } catch (e) { going = false; throw e; }
    restart("update");
  }
  /** Only this PC itself, not a phone or Mac that came in through Tailscale. Tailscale always adds these headers. */
  const isHere = (req) => req.headers.host === `localhost:${port}` && !Object.keys(req.headers).some((h) => /^(x-forwarded-|forwarded$|tailscale-|x-real-ip|via$)/.test(h));
  async function web(req, b) {
    const here = isHere(req); if (!b) return state(here);
    if (!able) throw new Error("This copy of Vanta can't update itself."); if (!here) throw Object.assign(new Error(`Open Vanta on the ${BOX} itself to do this.`), { code: 403 });
    if (b.do === "check") await check(); else if (b.do === "skip") { keep(file("seen.json"), { skip: String(b.version || "") }); tell({ type: "update" }); }
    else if (b.do === "go") await go(String(b.version || "")); else if (b.do === "back") { if (!before()) throw new Error("There's no earlier version to go back to."); mayGo(); restart("back"); } else throw new Error("Not found.");
    return state(here);
  }
  if (able) { setTimeout(() => on() && check(), 5000).unref(); setInterval(() => on() && Date.now() - checked > 24 * 3600000 && check(), 30 * 60000).unref(); }
  return { web, version: mine?.version || null };
}
