// Starts Vanta and stays with it. When an update was downloaded, it swaps the files while Vanta is closed and starts it again.
// If the new version doesn't start, it puts the old files back, so Vanta always comes up. "local", "parts" and "models" are never touched, except the "local/update" folder.
// Everything here is already in memory when the files change. The messages from server.mjs (update, back, ready, no) must keep their names: an old copy of this file starts the new server.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { load, keep, mayWrite, newer, open, unpack } from "./update.mjs";
import { BOX, MAC } from "../engine/host.mjs";

const ROOT = path.resolve(import.meta.dirname, ".."), DATA = path.resolve(process.env.VANTA_LOCAL || path.join(ROOT, "local")), U = path.join(DATA, "update"), at = (n) => path.join(ROOT, ...n.split("/")), up = (...n) => path.join(U, ...n);
const PATIENCE = Number(process.env.VANTA_START_MS) || 120000, nap = (ms) => new Promise((ok) => setTimeout(ok, ms)), say = (...a) => console.log(new Date().toISOString(), ...a);
const now = () => load(at("app/version.json")) || {};
process.on("SIGINT", () => {}); // Ctrl+C reaches Vanta itself too, which closes properly first

/** Virus scanners can hold a file for a moment. */
async function patient(go) { for (let i = 0; ; i++) try { return go(); } catch (e) { if (i > 20 || !/^(EBUSY|EPERM|EACCES)$/.test(e.code)) throw e; await nap(250); } }
/** Whole files only: written next to the old one, then swapped in one step. */
async function put(n, data) { const f = at(n); fs.mkdirSync(path.dirname(f), { recursive: true }); await patient(() => fs.writeFileSync(f + ".new", data)); await patient(() => fs.renameSync(f + ".new", f)); }
const drop = (n) => patient(() => { fs.rmSync(at(n), { force: true }); fs.rmSync(at(n) + ".new", { force: true }); });

/** Puts the files from before back. Can be done again if it was cut off. */
async function putBack() {
  const b = load(up("before", "list.json")); if (!b) throw new Error("the copy of the old version is missing");
  for (const n of b.saved) if (mayWrite(n)) await put(n, fs.readFileSync(up("before", "files", ...n.split("/")))); for (const n of b.added) if (mayWrite(n)) await drop(n);
  return b;
}
/** Checks the download once more, keeps a copy of every file it will change, and changes them. */
let aim = "";
async function change() {
  const was = now(), about = open(fs.readFileSync(up("next.json"), "utf8"), was.keys); aim = about.version; const files = unpack(about, fs.readFileSync(up("next.gz"))); if (MAC) for (const n of [...files.keys()]) if (/^[^/]+\.bat$/.test(n)) files.delete(n); // Windows' start files
  if (!newer(about.version, was.version)) throw new Error("that version isn't newer");
  const old = (was.files || []).filter((n) => mayWrite(n) && !files.has(n) && fs.existsSync(at(n))), saved = [...files.keys()].filter((n) => fs.existsSync(at(n))).concat(old), added = [...files.keys()].filter((n) => !fs.existsSync(at(n)));
  fs.rmSync(up("before.part"), { recursive: true, force: true }); for (const n of saved) { const to = up("before.part", "files", ...n.split("/")); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(at(n), to); }
  keep(up("before.part", "list.json"), { from: was.version, to: about.version, saved, added }); fs.rmSync(up("before"), { recursive: true, force: true }); await patient(() => fs.renameSync(up("before.part"), up("before")));
  keep(up("doing.json"), { from: was.version, to: about.version }); // from here on, a cut-off update is undone at the next start
  for (const [n, d] of files) await put(n, d); for (const n of old) await drop(n); return about.version;
}

let child = null;
/** Starts Vanta. ready: true once it and its engine are up, false when that fails. gone: what it asked for when it closed. */
function run() {
  let want = "", tellReady; const ready = new Promise((ok) => { tellReady = ok; });
  const p = child = spawn(process.execPath, [at("app/server.mjs")], { cwd: ROOT, stdio: ["inherit", "inherit", "inherit", "ipc"] });
  const gone = new Promise((ok) => { p.on("exit", (code) => { tellReady(false); ok({ want, code }); }); p.on("error", (e) => { say(e.message); tellReady(false); ok({ want: "", code: 1 }); }); });
  p.on("message", (m) => { if (m?.vanta === "update" || m?.vanta === "back") want = m.vanta; if (m?.vanta === "ready") tellReady(true); if (m?.vanta === "no") tellReady(false); });
  return { p, gone, ready };
}
async function tryIt() {
  const r = run(), t = setTimeout(() => r.p.kill(), PATIENCE), fine = await r.ready; clearTimeout(t);
  if (!fine) { r.p.kill(); await r.gone; } return { ...r, fine };
}
const clean = () => { for (const n of ["next.gz", "next.json", "doing.json", "before.part"]) fs.rmSync(up(n), { recursive: true, force: true }); };

/** Back to the old files, and only then forgets about the update, so a second cut-off can't leave it half done. */
async function undo() { if (fs.existsSync(up("before", "list.json"))) await putBack(); clean(); fs.rmSync(up("before"), { recursive: true, force: true }); }

let r = null;
if (fs.existsSync(up("doing.json"))) { // the PC went off, or the window was closed, halfway through an update
  const d = load(up("doing.json")) || {}; say("The last update was cut off. Putting the version from before back."); await undo(); keep(up("last.json"), { ok: false, from: d.from, to: d.to, why: "It was cut off halfway." });
}
for (;;) {
  r ||= run(); const { want, code } = await r.gone; r = null;
  if (!want) process.exit(code || 0);
  const was = now().version; let to = "", why = ""; aim = "";
  if (want === "back") {
    const b = load(up("before", "list.json")); say(`Going back to ${b?.from}.`);
    try { keep(up("doing.json"), { from: b.from, to: was }); await undo(); keep(up("seen.json"), { skip: was }); keep(up("last.json"), { ok: true, back: true, from: was, to: b.from }); } catch (e) { say("Going back didn't work:", e.message); }
    continue;
  }
  say("Updating. Keep this window open.");
  try { to = await change(); r = await tryIt(); if (!r.fine) why = `The new version didn't start on this ${BOX}.`; } catch (e) { why = e.message; }
  if (!why) { clean(); keep(up("last.json"), { ok: true, from: was, to }); say(`Vanta is now ${to}.`); continue; }
  r = null; say("The update didn't work:", why); 
  if (fs.existsSync(up("doing.json"))) await undo(); else clean(); keep(up("last.json"), { ok: false, from: was, to: aim, why }); say(`Vanta is back to ${was}.`);
}
