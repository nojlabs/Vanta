// Vanta on the PC: a chat app for your own computer, Mac, iPad and phone. Everything personal is in the local folder, which is never shared.
// No packages to install. It only listens on this PC (127.0.0.1); Tailscale passes the other devices on to it.
// Every device has to be approved once, and phones have a lock too (lock.mjs).
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn, execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { makeLock } from "./lock.mjs";
import { makeBring } from "./bring.mjs";
import { makeSmall } from "./small.mjs";
import { makeUpdate } from "./update.mjs";
import { MAC, HOST, BOX, inOurWords } from "../engine/host.mjs";
import { makeFiles } from "./files.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOME = os.homedir();
const DATA = path.resolve(process.env.VANTA_LOCAL || path.join(HERE, "..", "local")); // settings, keys, chats and files of this one person
const CONFIG = (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA, "config.json"), "utf8")); } catch (e) { if (e.code !== "ENOENT") throw new Error(`local/config.json has a mistake in it: ${e.message}`); return {}; } })();
fs.mkdirSync(path.join(DATA, "work"), { recursive: true, mode: 0o700 });
const WORK = fs.realpathSync(path.join(DATA, "work")); // pictures, videos and files made in chats
const ENGINE = path.join(HERE, "..", "engine", "agent.mjs");
const PORT = Number(process.env.VANTA_PORT || CONFIG.port || 4350);
const ORIGIN = new URL(process.env.VANTA_ADDRESS || CONFIG.address || `http://localhost:${PORT}`).origin; // the one address pages may use
const SETTINGS = path.join(DATA, "settings.json");
const SESSIONS = path.join(DATA, "chats");
const OFF_LIMITS = /[\\/]\.(ssh|aws|gnupg)[\\/]/i;

fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------------------------------------------------------------- settings
function loadSettings() {
  try { return { models: {}, ...JSON.parse(fs.readFileSync(SETTINGS, "utf8")) }; } catch { return { models: {} }; }
}
let settings = loadSettings();
function saveSettings() {
  const part = SETTINGS + ".part";
  fs.writeFileSync(part, JSON.stringify(settings, null, 2), { mode: 0o600 });
  fs.renameSync(part, SETTINGS);
}

// ---------------------------------------------------------------- the two computers' files (their Open Terminals)
const PLACES = MAC ? { mac: { name: "Mac", url: "" } } : { mac: { name: "Mac", url: CONFIG.macUrl || "" }, pc: { name: "PC", url: CONFIG.pcUrl || "http://127.0.0.1:8010" } };
const keyFile = (p) => path.join(DATA, `${p}.key.json`); // address and key, never sent to a page
const saved = (p) => { try { return JSON.parse(fs.readFileSync(keyFile(p), "utf8")); } catch { return {}; } };
async function tryPlace(p, { url, key }, ms = 8000) {
  const n = PLACES[p].name;
  let r; try { r = await fetch(new URL("/files/cwd", url), { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(ms) }); } catch { throw new Error(`The ${n} didn't answer at that address. Check that it's awake and Tailscale is connected.`); }
  if (r.status === 401 || r.status === 403) throw new Error(`The ${n} didn't accept that key.`);
  if (!r.ok) throw new Error(`The ${n} answered with error ${r.status}.`);
}
/** The key only ever travels encrypted: https, inside this PC, or a Tailscale address (100.64 to 100.127). */
const safeUrl = (u) => u.protocol === "https:" || u.protocol === "http:" && (u.hostname === "127.0.0.1" || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(u.hostname));
let awake = {};
async function checkPlaces() {
  const now = {};
  await Promise.all(Object.keys(PLACES).map(async (p) => { const s = saved(p); if (s.key) now[p] = await tryPlace(p, s, 5000).then(() => true, () => false); else if (p === HOST) now[p] = true; }));
  if (JSON.stringify(now) !== JSON.stringify(awake)) { awake = now; tell({ type: "awake", awake }); }
  return awake;
}
function setPlace(id, place) {
  const places = { ...settings.places }; if (place) places[id] = !MAC && place === "pc" ? "pc" : "mac"; else delete places[id];
  if (JSON.stringify(places) !== JSON.stringify(settings.places || {})) { settings = { ...settings, places, ...(place ? { place: places[id] } : {}) }; saveSettings(); }
}

// ---------------------------------------------------------------- folders, saved prompts and memory
const line = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
function putIn(id, folder) {
  const inFolder = { ...settings.inFolder }; if (folder && settings.folders?.some((f) => f.id === folder)) inFolder[id] = folder; else delete inFolder[id];
  if (JSON.stringify(inFolder) !== JSON.stringify(settings.inFolder || {})) { settings = { ...settings, inFolder }; saveSettings(); share(); }
}
/** The switches in Settings, and what they are until the person changes them. */
const START = { updates: true, autoName: true, followUps: true, queue: true, foldSteps: true, foldCode: true, sendKey: "enter", pasteFile: true, web: "auto", instructions: "" };
const CHOICES = { sendKey: ["enter", "cmd"], web: ["auto", "on", "off"] };
const pref = (k) => settings[k] ?? START[k];
/** Settings for one chat. Only what differs from the model's own is kept. */
function setOwn(id, v) {
  const chats = { ...settings.chats }, o = {};
  if (v && typeof v === "object") {
    const t = String(v.instructions || "").trim().slice(0, 8000), temp = v.params?.temperature; if (t) o.instructions = t;
    if (CHOICES.web.includes(v.web)) o.web = v.web; if (typeof v.thinking === "string" && /^[a-z]{2,8}$/.test(v.thinking)) o.thinking = v.thinking;
    if (typeof temp === "number" && temp >= 0 && temp <= 2) o.params = { temperature: temp }; if (Number.isInteger(v.maxTokens) && v.maxTokens > 0) o.maxTokens = v.maxTokens;
  }
  if (Object.keys(o).length) chats[id] = o; else delete chats[id];
  if (JSON.stringify(chats) !== JSON.stringify(settings.chats || {})) { settings = { ...settings, chats }; saveSettings(); share(); }
}
const share = () => tell({ type: "settings", settings });

// ---- long pasted text, kept as files. The model gets short ones whole, and the start of long ones plus a tool to read on.
const PASTES = path.join(DATA, "pastes"), WHOLE = 8000, PASTE = /\n*<pasted file="([0-9a-f-]{36}\.txt)" characters="(\d+)"(?: name="([^"]*)")?[^>]*>\n[\s\S]*?\n<\/pasted>/g;
const pasteFile = (n) => { if (!/^[0-9a-f-]{36}\.txt$/.test(n)) throw new Error("That pasted text can't be found."); return path.join(PASTES, n); };
async function pasteTag(n) {
  let t; try { t = await fsp.readFile(pasteFile(n), "utf8"); } catch { throw new Error("That pasted text can't be found."); }
  let title = ""; try { title = await fsp.readFile(pasteFile(n) + ".name", "utf8"); } catch {} // a dropped file keeps its own name
  const whole = t.length <= WHOLE, shown = (whole ? t : t.slice(0, 1500)).replace(/<\/pasted/gi, "<\\/pasted");
  return `<pasted file="${n}" characters="${t.length}"${title ? ` name="${title}"` : ""}${whole ? "" : ' shown="only the first 1500, use read_pasted for the rest"'}>\n${shown}\n</pasted>`;
}
const MEMORY = path.join(DATA, "memory.json");
const facts = () => { try { return JSON.parse(fs.readFileSync(MEMORY, "utf8")); } catch { return []; } };
const keepFacts = (list) => { fs.writeFileSync(MEMORY + ".part", JSON.stringify(list, null, 2), { mode: 0o600 }); fs.renameSync(MEMORY + ".part", MEMORY); tell({ type: "memory" }); };

// ---------------------------------------------------------------- pages that are open
const pages = new Map(); // open page -> its device
const tell = (msg) => { const line = `data: ${JSON.stringify(msg)}\n\n`; for (const r of pages.keys()) r.write(line); };

// ---------------------------------------------------------------- messages, the way the page shows them
const PHOTO = /\n*\[(?:Photo|Video): ([^\]\n]+)\]/g;
const CLIP = /\.(mp4|mov|webm)$/i; // a video added to a message rides along with the photos
const REDO = /\n*\[Redo: [^\]\n]+\]/g;
const textOf = (c) => typeof c === "string" ? c : (c || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
const seenFiles = new Set(); // files the engine's own tools named, so the page may show them
const allow = (p) => { if (typeof p === "string" && path.isAbsolute(p)) seenFiles.add(p); return p; };
/** How one answer went, from the model's own count and the clock here. first: until the first word. */
const statsOf = (u, from, first, end) => { const ms = first && end - first; return { out: u?.output || 0, in: u?.input || 0, cached: u?.cacheRead || 0, first: from && first ? first - from : 0, ms: from ? end - from : 0, rate: ms > 200 && u?.output > 1 ? u.output / (ms / 1000) : 0 }; };
const absolute = (p) => typeof p !== "string" ? null : allow(path.resolve(WORK, p.replace(/^~(?=\/)/, HOME)));

function userItem(id, content) {
  const raw = textOf(content), photos = [];
  for (const m of raw.replace(PASTE, "").matchAll(PHOTO)) photos.push(allow(m[1]));
  const pastes = [...raw.matchAll(PASTE)].map((m) => ({ name: m[1], size: Number(m[2]), ...(m[3] ? { title: m[3] } : {}) }));
  const loose = Array.isArray(content) ? content.filter((b) => b.type === "image").length - photos.filter((p) => !CLIP.test(p || "")).length : 0;
  return { id, who: "me", text: raw.replace(PASTE, "").replace(PHOTO, "").replace(REDO, "").trim(), photos, pastes, loose: Math.max(loose, 0) };
}
function toolItem(id, name, args) {
  const from = args?.imagePath || args?.targetPath || null;
  return { id, who: "tool", name, args: args || {}, from: from ? absolute(from) : null, state: "run", text: "", files: [], started: Date.now() };
}
function finishTool(item, result, isError) {
  item.state = isError ? "error" : "done";
  item.text = textOf(result?.content).slice(0, 20000);
  item.files = (Array.isArray(result?.details?.files) ? result.details.files : []).map(absolute).filter(Boolean);
}
function finishPi(item, m) {
  item.text = textOf(m.content);
  item.thinking = (m.content || []).filter((b) => b.type === "thinking").map((b) => b.thinking).join("\n");
  if (m.stopReason === "error") item.error = m.errorMessage || "The model stopped with an error.";
  if (m.stopReason === "aborted") item.stopped = true;
  if (m.usage?.output) item.stats = { out: m.usage.output };
  item.live = false;
}
/** Session entries (pi's file, or its live copy) to page items, along the chat's current branch. */
function itemsFrom(entries, leafId) {
  const byId = new Map(entries.filter((e) => e.id).map((e) => [e.id, e]));
  const branch = [];
  for (let e = byId.get(leafId) || entries[entries.length - 1]; e; e = byId.get(e.parentId)) branch.unshift(e);
  const items = [], tools = new Map();
  for (const e of branch) {
    if (e.type === "compaction") items.push({ id: e.id, who: "note", text: "Older messages were summed up to make room" });
    if (e.type !== "message") continue;
    const m = e.message;
    if (m.role === "user") items.push(userItem(e.id, m.content));
    else if (m.role === "assistant") {
      const it = { id: e.id, who: "pi", text: "", thinking: "" };
      finishPi(it, m);
      if (it.text || it.thinking || it.error || it.stopped) items.push(it);
      for (const b of m.content || []) if (b.type === "toolCall") {
        const t = toolItem(b.id, b.name, b.arguments);
        t.state = "error"; t.text = "This didn't finish.";
        tools.set(b.id, t); items.push(t);
      }
    } else if (m.role === "toolResult" && tools.has(m.toolCallId)) finishTool(tools.get(m.toolCallId), m, m.isError);
  }
  return items;
}

// ---------------------------------------------------------------- saved chats (pi's own session files)
const summaries = new Map(); // file -> {stamp, summary}
function parseEntries(raw) {
  const out = [];
  for (const line of raw.split("\n")) if (line.trim()) try { out.push(JSON.parse(line)); } catch {}
  return out;
}
/** "New chat" and the like say nothing, so such a chat counts as not named yet. */
const realName = (n) => /^\W*(an? )?(new|untitled|unnamed|empty) (chat|conversation)\W*$/i.test(n || "") ? "" : n || "";
const titleOf = (name, items) => (realName(name) || items.find((i) => i.who === "me" && i.text)?.text || (items.some((i) => i.pastes?.length) ? items.flatMap((x) => x.pastes || []).find((x) => x.title)?.title || "Pasted text" : items.some((i) => i.photos?.some((p) => CLIP.test(p || ""))) ? "Video" : "Photo")).replace(/\s+/g, " ").slice(0, 80);
async function summarize(file) {
  const st = await fsp.stat(file), stamp = `${st.mtimeMs}:${st.size}`, old = summaries.get(file);
  if (old?.stamp === stamp) return old.summary;
  const entries = parseEntries(await fsp.readFile(file, "utf8")), head = entries.find((e) => e.type === "session");
  if (!head) return null;
  const items = itemsFrom(entries.filter((e) => e.type !== "session"));
  const names = entries.filter((e) => e.type === "session_info");
  const last = entries.filter((e) => e.type === "message" && e.message.role !== "system").pop();
  const summary = !items.some((i) => i.who === "me") ? null : {
    id: head.id, file, title: titleOf(names[names.length - 1]?.name, items), at: Date.parse(last?.timestamp || head.timestamp),
    words: items.filter((i) => i.who === "me" || i.who === "pi").map((i) => i.text).join(" ").toLowerCase(),
    files: items.flatMap((i) => i.files || []),
  };
  summaries.set(file, { stamp, summary });
  return summary;
}
async function savedChats() {
  let names = [];
  try { names = (await fsp.readdir(SESSIONS)).filter((n) => n.endsWith(".jsonl")); } catch {}
  const all = [];
  for (const n of names) try { const s = await summarize(path.join(SESSIONS, n)); if (s) all.push(s); } catch (e) { log("skipped a chat file:", e.message); }
  return all;
}
async function listChats(find) {
  const word = (find || "").trim().toLowerCase(), all = new Map();
  for (const s of await savedChats()) all.set(s.id, s);
  for (const c of live.values()) if (c.items.some((i) => i.who === "me")) {
    const s = all.get(c.id);
    all.set(c.id, { ...s, id: c.id, title: c.name || s?.title || titleOf(null, c.items), at: c.at || s?.at || Date.now(), busy: c.busy, words: s?.words || c.items.map((i) => i.text || "").join(" ").toLowerCase(), files: s?.files || [] });
  }
  return [...all.values()].filter((s) => !word || s.title.toLowerCase().includes(word) || s.words.includes(word)).sort((a, b) => b.at - a.at);
}

// ---------------------------------------------------------------- the overnight queue
// Each job is a message that goes into its own new chat once nothing else is being made. It's kept on disk.
const LATER = path.join(DATA, "later.json"), PATIENCE = Number(process.env.VANTA_PATIENCE) || 10 * 60000;
let jobs = [], starting = false, holder = null;
try { jobs = JSON.parse(fs.readFileSync(LATER, "utf8")); } catch {}
for (const j of jobs) if (j.state === "making") { j.state = "failed"; j.note = "Vanta restarted while it was making this."; }
const left = () => jobs.filter((j) => j.state === "waiting" || j.state === "making").length;
function keepJobs() {
  try { fs.writeFileSync(LATER + ".part", JSON.stringify(jobs, null, 2), { mode: 0o600 }); fs.renameSync(LATER + ".part", LATER); } catch (e) { log("queue:", e.message); }
  stayUp(left() > 0); tell({ type: "later", left: left() });
}
/** The computer mustn't go to sleep halfway through the night. This only holds it awake while jobs are left; no setting changes. */
function stayUp(on) {
  if (!on) { holder?.kill(); holder = null; return; }
  if (holder) return;
  if (MAC) { holder = spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" }); holder.on("error", (e) => log("stay awake:", e.message)); holder.on("exit", () => { holder = null; }); return; }
  if (process.platform !== "win32") return;
  const script = `$p = Add-Type -Name P -Namespace N -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'; while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) { $null = $p::SetThreadExecutionState([uint32]2147483649); Start-Sleep 30 }`;
  holder = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { stdio: "ignore", windowsHide: true });
  holder.on("error", (e) => log("stay awake:", e.message)); holder.on("exit", () => { holder = null; });
}
async function nextJob() {
  const now = jobs.find((j) => j.state === "making");
  if (now) { // Nobody is there to answer a question at night, so after a while the answer is no.
    const c = live.get(now.chat);
    if (!c?.asks.size) now.asked = 0; else if (!now.asked) now.asked = Date.now(); else if (Date.now() - now.asked > PATIENCE) for (const id of [...c.asks.keys()]) c.answer(id, { cancelled: true }, "No answer");
    return;
  }
  const j = jobs.find((x) => x.state === "waiting");
  if (!j || starting || off || [...live.values()].some((c) => c.busy)) return;
  starting = true;
  try {
    await tick(); if (["making", "off", "nochat", "nopics"].includes(pc.state) || !jobs.includes(j) || [...live.values()].some((c) => c.busy)) return;
    const c = await newChat(); setPlace(c.id, j.place || HOST); if (j.folder) putIn(c.id, j.folder);
    j.state = "making"; j.chat = c.id; j.asked = 0; j.note = ""; keepJobs();
    c.send(j.model, j.text, j.photos, null, j.pastes).catch((e) => { log("queue:", e.message); jobDone(c, e.message); });
  } catch (e) { log("queue:", e.message); j.state = "failed"; j.note = e.message; keepJobs(); } finally { starting = false; }
}
function jobDone(c, error) {
  const j = jobs.find((x) => x.chat === c.id && x.state === "making"); if (!j) return;
  const from = c.items.slice(c.items.findLastIndex((x) => x.who === "me")), made = from.flatMap((x) => x.files || []).length, last = c.items[c.items.length - 1];
  const broke = error || last?.error || (last?.stopped ? "Stopped." : "") || (!made && from.find((x) => x.who === "tool" && x.state === "error")?.text) || "";
  j.state = broke ? "failed" : "done"; j.made = made; j.note = broke === "Blocked by user" ? "It needed a Yes, so it skipped that step." : String(broke).slice(0, 200); j.ended = Date.now(); keepJobs();
  setTimeout(nextJob, 1000);
}
setInterval(() => nextJob().catch((e) => log("queue:", e.message)), Number(process.env.VANTA_QUEUE_EVERY) || 15000).unref();
stayUp(left() > 0);

// ---------------------------------------------------------------- one engine for each open chat
const live = new Map(); // chat id -> Chat
/** How much of a chat the model has to read, as the model server counted it. */
const usedBy = (m) => {
  const over = /request \((\d+) tokens\) exceeds|"n_prompt_tokens":\s*(\d+)/.exec(m?.errorMessage || ""); if (over) return Number(over[1] || over[2]);
  const u = m?.stopReason === "error" || m?.stopReason === "aborted" ? null : m?.usage; return u ? u.totalTokens || (u.input || 0) + (u.output || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0) || null : null;
};
/** The last count on this branch, or nothing right after a sum up, until the model has read it again. */
function usedIn(entries, leafId) {
  const byId = new Map(entries.filter((e) => e.id).map((e) => [e.id, e]));
  for (let e = byId.get(leafId); e; e = byId.get(e.parentId)) { if (e.type === "compaction") return null; const n = e.type === "message" && e.message.role === "assistant" && usedBy(e.message); if (n) return n; }
  return null;
}
// pi's own commands. the engine only knows these in a terminal, so as a message they would just confuse the model.
const PI_COMMANDS = new Set("restart settings model tree thinking scoped-models export import share bug copy name session changelog hotkeys fork clone trust login logout new compact resume reload quit exit help clear mcp".split(" "));
class Chat {
  constructor(file, copy) {
    this.file = file; this.copy = copy; every.add(this); const woke = off; off = false;
    this.items = []; this.busy = false; this.asks = new Map(); this.waiting = new Map(); this.queue = []; this.next = []; this.at = 0; this.used = Date.now(); this.err = "";
    const args = [];
    if (file) args.push("--session", file);
    this.child = spawn(process.execPath, [ENGINE, ...args], { cwd: WORK, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: { ...process.env, VANTA_LOCAL: DATA, VANTA_SESSIONS: SESSIONS, VANTA_SETTINGS_FILE: SETTINGS, VANTA_KEYS_FOLDER: DATA } });
    const dec = new StringDecoder("utf8"); let buf = "";
    this.child.stdout.on("data", (d) => {
      buf += dec.write(d);
      for (let i; (i = buf.indexOf("\n")) >= 0;) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let rec; try { rec = JSON.parse(line); } catch { continue; }
        try { this.record(rec); } catch (e) { log("event problem:", rec.type, e.stack); }
      }
    });
    this.child.stderr.on("data", (d) => { this.err = (this.err + d).slice(-4000); });
    this.child.stdin.on("error", () => {});
    this.child.on("error", (e) => this.gone(e.code === "ENOENT" ? `Vanta can't find the engine on the ${BOX}.` : e.message));
    this.child.on("exit", (code) => this.gone(code ? `The engine stopped unexpectedly. ${this.err.trim().split("\n").slice(-3).join(" ")}` : ""));
    this.ready = this.start();
    this.ready.then(() => woke && tell({ type: "pi", on: true }), () => {});
  }
  async start() {
    if (this.copy && (await this.ask({ type: "clone" }, 60000)).cancelled) throw new Error("That chat couldn't be copied.");
    const s = await this.ask({ type: "get_state" }, 60000);
    this.id = s.sessionId; this.name ||= realName(s.sessionName); this.model = s.model; this.level = this.normal = usualLevel = s.thinkingLevel; if (held.has(this.id)) { this.queue = held.get(this.id); held.delete(this.id); }
    const e = await this.ask({ type: "get_entries" }, 60000);
    this.items = itemsFrom(e.entries, e.leafId); this.tokens = usedIn(e.entries, e.leafId);
    live.set(this.id, this);
    return this;
  }
  write(o) { if (!this.dead) this.child.stdin.write(JSON.stringify(o) + "\n"); }
  ask(cmd, ms = 30000) {
    if (this.dead) return Promise.reject(new Error(this.dead));
    const id = randomUUID();
    return new Promise((ok, no) => {
      const t = ms ? setTimeout(() => { this.waiting.delete(id); no(new Error(`The engine didn't answer (${cmd.type}).`)); }, ms) : null;
      this.waiting.set(id, { ok, no, t });
      this.write({ id, ...cmd });
    });
  }
  gone(why) {
    if (this.dead) return;
    this.dead = why || "The engine closed."; every.delete(this);
    for (const w of this.waiting.values()) { clearTimeout(w.t); w.no(new Error(this.dead)); }
    this.waiting.clear();
    if (live.get(this.id) === this) live.delete(this.id);
    if (spare === this) spare = null;
    if (this.busy) { this.put(this.leaving ? { id: randomUUID(), who: "pi", text: "", stopped: true } : { id: randomUUID(), who: "pi", text: "", error: this.dead }); this.settle(); }
    if (why && !this.leaving) log(why);
  }
  close() { this.left ||= this.dead ? Promise.resolve() : new Promise((ok) => this.child.once("exit", ok)); this.child.stdin.end(); setTimeout(() => { if (!this.dead) this.child.kill(); }, 5000).unref(); return this.left; }
  put(item) {
    const i = this.items.findIndex((x) => x.id === item.id);
    if (i < 0) this.items.push(item); else this.items[i] = item;
    tell({ chat: this.id, type: "item", item });
  }
  settle() {
    this.busy = false; this.now = null; this.status = null; this.at = this.used = Date.now();
    for (const a of this.asks.values()) this.put({ ...a, answer: "No answer" });
    this.asks.clear();
    for (const t of this.items) if (t.who === "tool" && t.state === "run") { t.state = "error"; t.text = "Stopped."; this.put(t); }
    const from = this.items.slice(this.items.findLastIndex((x) => x.who === "me"));
    tell({ chat: this.id, type: "busy", busy: false, made: from.flatMap((x) => x.files || []).length });
    tell({ type: "chats" });
    const last = this.items[this.items.length - 1], fine = last?.who === "pi" && !last.error && !last.stopped;
    if (this.leaving) return;
    jobDone(this);
    if (this.queue.length && fine) return this.sendNext();
    if (fine) this.hint();
    trim();
  }
  /** Messages sent while it was still answering wait here, and go out one at a time. After an error they wait for the person. */
  line() { tell({ chat: this.id, type: "queue", queue: this.queue.map(({ id, text, photos, pastes }) => ({ id, text, photos, pastes })) }); }
  sendNext(id) {
    if (this.busy) return; const i = id ? this.queue.findIndex((q) => q.id === id) : 0, [q] = i < 0 ? [] : this.queue.splice(i, 1); if (!q) return;
    this.line(); this.send(q.model, q.text, q.photos, null, q.pastes).catch((e) => log("send:", e.message));
  }
  /** Asks for a chat name and follow-up questions with one small extra request, only while nothing else needs the graphics card. */
  hint() {
    const name = pref("autoName") && !this.name, next = pref("followUps");
    if (this.dead || !name && !next || pc.state === "making" || [...live.values()].some((c) => c.busy) || this.tokens > .85 * this.model?.contextWindow) return;
    this.ask({ type: "prompt", message: `/vanta-hint ${[name && "name", next && "next"].filter(Boolean).join(" ")}` }).catch(() => {});
  }
  hinted({ title, next }) {
    if (this.busy) return; title = realName(title); // no real name yet: it asks again after the next answer
    if (title && !this.name && pref("autoName")) { this.name = title; this.ask({ type: "set_session_name", name: title }).then(() => tell({ type: "chats" })).catch(() => {}); }
    if (next?.length && pref("followUps")) { this.next = next; tell({ chat: this.id, type: "next", next }); }
  }
  say(status) { this.status = status; tell({ chat: this.id, type: "status", status }); }
  record(r) {
    if (r.type === "response") {
      const w = this.waiting.get(r.id); if (!w) return;
      this.waiting.delete(r.id); clearTimeout(w.t);
      return r.success ? w.ok(r.data) : w.no(new Error(r.error || "The engine refused that."));
    }
    if (r.type === "extension_ui_request") {
      if (["select", "confirm", "input", "editor"].includes(r.method)) {
        const a = { id: r.id, who: "ask", method: r.method, title: r.title || "", message: r.message || "", options: r.options || [], hint: r.placeholder || "", prefill: r.prefill || "" };
        this.asks.set(r.id, a); this.put(a);
        if (r.timeout) setTimeout(() => { if (this.asks.delete(r.id)) this.put({ ...a, answer: "No answer in time" }); }, r.timeout);
      } else if (r.method === "setStatus" && r.statusKey === "vanta-hint" && r.statusText) { try { this.hinted(JSON.parse(r.statusText)); } catch {} }
      else if (r.method === "notify") tell({ chat: this.id, type: "toast", text: r.message });
      return;
    }
    if (r.type === "turn_start") { this.from = Date.now(); this.first = 0; }
    else if (r.type === "message_start" && r.message?.role === "assistant") { this.say(null); this.now = { id: randomUUID(), who: "pi", text: "", thinking: "", live: true }; }
    else if (r.type === "message_update" && this.now) {
      if (/_delta$/.test(r.assistantMessageEvent.type)) this.first ||= Date.now();
      const e = r.assistantMessageEvent, k = e.type === "text_delta" ? "text" : e.type === "thinking_delta" ? "thinking" : null;
      if (!k) return;
      const first = !this.items.includes(this.now);
      this.now[k] += e.delta;
      if (first) this.put(this.now); else tell({ chat: this.id, type: "delta", id: this.now.id, k, d: e.delta });
    } else if (r.type === "message_end" && r.message?.role === "assistant") {
      const it = this.now || { id: randomUUID(), who: "pi" }; this.now = null;
      finishPi(it, r.message);
      if (r.message.usage?.output) { this.speed = it.stats = statsOf(r.message.usage, this.from, this.first, Date.now()); tell({ chat: this.id, type: "speed", speed: this.speed }); }
      if (it.text || it.thinking || it.error || it.stopped) this.put(it);
      const n = usedBy(r.message); if (n) this.count(n);
    } else if (r.type === "tool_execution_start") this.put(toolItem(r.toolCallId, r.toolName, r.args));
    else if (r.type === "tool_execution_update" || r.type === "tool_execution_end") {
      const t = this.items.find((x) => x.id === r.toolCallId); if (!t) return;
      if (r.type.endsWith("end") && /^(remember|forget)$/.test(t.name)) tell({ type: "memory" });
      if (r.type.endsWith("end")) finishTool(t, r.result, r.isError || r.result?.isError); else t.text = textOf(r.partialResult?.content).slice(-4000);
      this.put(t);
    } else if (r.type === "auto_retry_start") {
      const i = this.items.findLastIndex((x) => x.error);
      if (i >= 0) { const [x] = this.items.splice(i, 1); tell({ chat: this.id, type: "drop", id: x.id }); }
      this.say("Trying again");
    } else if (r.type === "compaction_start") this.say("Summing up older messages to make room");
    else if (r.type === "compaction_end") { this.say(null); if (r.result) { this.put({ id: randomUUID(), who: "note", text: "Older messages were summed up to make room" }); this.count(null); } }
    else if (r.type === "agent_settled") this.settle();
  }
  count(n) { this.tokens = n; tell({ chat: this.id, type: "tokens", tokens: n }); }
  /** Sums up the older messages now, instead of when the chat is nearly full. */
  async sumUp(modelId, keep) {
    if (this.busy) throw new Error("It's still working on the last message.");
    if (!this.items.some((i) => i.who === "me")) throw new Error("There's nothing to sum up yet.");
    this.busy = true; tell({ chat: this.id, type: "busy", busy: true }); this.say("Summing up older messages");
    try { await this.pick(modelId); await this.ask({ type: "compact", ...(keep ? { customInstructions: keep } : {}) }, 0); }
    catch (e) { throw new Error(/nothing to compact|already compacted/i.test(e.message) ? "There's nothing older to sum up. A new chat has the most room." : /cancel|abort/i.test(e.message) ? "Stopped. Nothing was summed up." : e.message); }
    finally { if (this.busy) this.settle(); }
  }
  /** Goes back to just before one of the person's messages. the engine keeps the later ones in the chat's file, but they leave the chat. */
  async backTo(itemId) {
    const mine = this.items.filter((i) => i.who === "me"), n = mine.findIndex((i) => i.id === itemId); if (n < 0) throw new Error("That message isn't there anymore.");
    const look = () => this.ask({ type: "get_entries" }, 60000);
    let e = await look(); const saved = itemsFrom(e.entries, e.leafId).filter((i) => i.who === "me"), it = saved[n];
    if (saved.length !== mine.length || it.text !== mine[n].text) throw new Error("That message can't be changed. Reload this chat and try again.");
    const parent = e.entries.find((x) => x.id === it.id).parentId ?? null;
    await this.ask({ type: "prompt", message: `/vanta-back ${it.id}` }, 60000);
    e = await look(); if ((e.leafId ?? null) !== parent) throw new Error("The engine couldn't go back to that message.");
    this.items = parent ? itemsFrom(e.entries, parent) : []; this.tokens = parent ? usedIn(e.entries, parent) : null;
    tell({ chat: this.id, type: "again" });
  }
  async pick(modelId) {
    const all = await models(), m = all.find((x) => x.id === modelId) || all.find((x) => x.id === this.model?.id);
    if (!m) throw new Error("The engine has no models set up.");
    if (m.id !== this.model?.id || m.provider !== this.model?.provider) {
      await this.ask({ type: "set_model", provider: m.provider, modelId: m.id });
      this.model = m; this.level = this.normal = (await this.ask({ type: "get_state" })).thinkingLevel;
    }
    const own = settings.chats?.[this.id]?.thinking, level = own && levelsOf(m).includes(own) ? own : settings.models[m.id]?.thinking || this.normal;
    if (level !== this.level) { await this.ask({ type: "set_thinking_level", level }); this.level = level; }
    return m;
  }
  async send(modelId, text, photos, back, pastes = []) {
    if (this.busy) throw new Error("It's still working on the last message.");
    this.busy = true; this.next = []; tell({ chat: this.id, type: "next", next: [] });
    for (const c of live.values()) if (c !== this && !c.busy) c.ask({ type: "prompt", message: "/vanta-quiet" }).catch(() => {}); // the graphics card is for this answer now
    try {
      const tags = await Promise.all(pastes.map(pasteTag)), m = await this.pick(modelId);
      if (back) await this.backTo(back);
      const images = [];
      if (m.input?.includes("image")) for (const p of photos.filter((x) => !CLIP.test(x))) images.push({ type: "image", mimeType: TYPES[path.extname(p).toLowerCase()], data: (await fsp.readFile(p)).toString("base64") });
      const message = [text, ...tags, ...photos.map((p) => `[${CLIP.test(p) ? "Video" : "Photo"}: ${p}]`)].filter(Boolean).join("\n\n");
      this.at = Date.now();
      const mine = userItem(randomUUID(), message);
      this.put(mine);
      tell({ chat: this.id, type: "busy", busy: true }); tell({ type: "chats" });
      const done = await this.ask({ type: "prompt", message, ...(images.length ? { images } : {}) }, 0);
      if (done?.disposition === "handled") this.settle();
    } catch (e) { if (this.busy) { this.put({ id: randomUUID(), who: "pi", text: "", error: e.message }); this.settle(); } throw e; }
  }
  async stop() { await this.ask({ type: "clear_queue" }).catch(() => {}); for (const id of [...this.asks.keys()]) this.answer(id, { cancelled: true }, "Stopped"); await this.ask({ type: "abort" }, 60000); if (this.busy) this.settle(); }
  answer(id, reply, label) {
    const a = this.asks.get(id); if (!a) return false;
    this.asks.delete(id); this.write({ type: "extension_ui_response", id, ...reply }); this.put({ ...a, answer: label });
    return true;
  }
}
/** Move a deleted chat to Vanta's own "deleted" folder. Never erases it. */
async function putAway(file) {
  const dir = path.join(DATA, "deleted"); await fsp.mkdir(dir, { recursive: true });
  const to = path.join(dir, `${Date.now()}-${path.basename(file)}`);
  await fsp.rename(file, to); return to;
}
// What a deleted chat needs to go back where it was: its computer, folder and own settings.
const BIN = path.join(DATA, "deleted"), BIN_LIST = path.join(BIN, "list.json");
const binList = () => { try { return JSON.parse(fs.readFileSync(BIN_LIST, "utf8")); } catch { return {}; } };
const keepBin = (list) => { fs.writeFileSync(BIN_LIST + ".part", JSON.stringify(list, null, 2), { mode: 0o600 }); fs.renameSync(BIN_LIST + ".part", BIN_LIST); };
/** Every chat in the "deleted" folder that can go back, last deleted first. */
async function deletedChats() {
  let names = [];
  try { names = (await fsp.readdir(BIN)).filter((n) => /^\d+-.+\.jsonl$/.test(n)); } catch {}
  const have = new Set((await savedChats()).map((s) => s.id)), all = [];
  for (const n of names.sort((a, b) => parseInt(b) - parseInt(a))) try {
    const s = await summarize(path.join(BIN, n)); if (!s || have.has(s.id)) continue;
    have.add(s.id); all.push({ key: n, id: s.id, title: s.title, gone: parseInt(n) });
  } catch (e) { log("skipped a deleted chat:", e.message); }
  return all;
}
async function restoreChats(keys) {
  const can = new Map((await deletedChats()).map((c) => [c.key, c])), kept = binList(); let back = 0;
  for (const key of new Set(keys)) try {
    const c = can.get(key); if (!c) continue;
    const from = path.join(BIN, key), to = path.join(SESSIONS, key.replace(/^\d+-/, "")); if (fs.existsSync(to)) continue;
    await fsp.mkdir(SESSIONS, { recursive: true }); await fsp.rename(from, to); summaries.delete(from);
    // Chats deleted before this list existed didn't note their computer, so go by the last file tool they used.
    const w = kept[key] || {}, used = w.place ? null : (await fsp.readFile(to, "utf8")).match(/"name":"(pc|mac)_[a-z]+"/g)?.pop(), place = w.place || (used?.includes('"pc_') ? "pc" : null);
    if (place) { const last = settings.place; setPlace(c.id, place); settings = { ...settings, place: last }; saveSettings(); }
    if (w.folder) putIn(c.id, w.folder); if (w.own) setOwn(c.id, w.own);
    delete kept[key]; back++;
  } catch (e) { log("restore chat:", e.message); }
  if (back) { keepBin(kept); share(); tell({ type: "chats" }); }
  return { back };
}
/** Deletes one chat, and says what it takes to bring it back. */
async function dropChat(id) {
  const c = live.get(id); if (c?.busy) throw new Error("It's still working in that chat. Stop it first.");
  if (c) { live.delete(id); await c.close(); }
  const s = (await savedChats()).find((x) => x.id === id), was = { id, file: s?.file, place: settings.places?.[id], folder: settings.inFolder?.[id], own: settings.chats?.[id] };
  if (s) { was.to = await putAway(s.file); summaries.delete(s.file); keepBin({ ...binList(), [path.basename(was.to)]: { place: was.place, folder: was.folder, own: was.own } }); }
  const last = settings.place; setPlace(id, null); putIn(id, null); setOwn(id, null); if (settings.place !== last) { settings = { ...settings, place: last }; saveSettings(); }
  tell({ type: "gone", id }); return was;
}
const undoable = new Map(); // one Delete of several chats -> what it took away, until Vanta restarts
const TRASH = path.join(DATA, "deleted", "pictures"), TRASH_LIST = path.join(TRASH, "list.json");
const trashList = () => { try { return JSON.parse(fs.readFileSync(TRASH_LIST, "utf8")); } catch { return []; } };
const keepTrash = (list) => { fs.writeFileSync(TRASH_LIST + ".part", JSON.stringify(list, null, 2), { mode: 0o600 }); fs.renameSync(TRASH_LIST + ".part", TRASH_LIST); };
/** Windows can hold on to a file for a moment, for example right after a video was playing. */
async function moveFile(from, to) {
  for (let i = 0; ; i++) try { return await fsp.rename(from, to); } catch (e) { if (i > 4 || !/^(EBUSY|EPERM|EACCES)$/.test(e.code)) throw e; await new Promise((ok) => setTimeout(ok, 200)); }
}
/** Moves pictures and videos to the "deleted" folder. Only ones from Vanta's own workspace, and never one that's being worked on. */
const little = makeSmall(path.join(DATA, "small"), () => { try { return JSON.parse(fs.readFileSync(path.join(DATA, "config.json"), "utf8")).python || ""; } catch { return ""; } });
async function trash(files) {
  const id = randomUUID(), list = trashList(), gone = [], home = fs.realpathSync(WORK) + path.sep; let used = 0, other = 0;
  const busy = new Set([...live.values()].filter((c) => c.busy).flatMap((c) => c.items.slice(c.items.findLastIndex((x) => x.who === "me")).flatMap((i) => [i.from, ...(i.photos || [])])).filter(Boolean));
  await fsp.mkdir(TRASH, { recursive: true });
  for (const f of [...new Set(files)]) {
    const real = mayShow(f); if (busy.has(f)) { used++; continue; } if (!real || !real.startsWith(home)) { other++; continue; }
    const to = path.join(TRASH, `${Date.now()}-${list.length}-${path.basename(real)}`);
    try { await moveFile(real, to); little.forget(real); list.push({ id, file: f, from: real, to, at: Date.now() }); gone.push(f); } catch (e) { other++; log("delete picture:", e.message); }
  }
  if (gone.length) { keepTrash(list); tell({ type: "files", gone }); }
  return { id, gone, used, other };
}
/** Puts back what one Delete moved away. */
async function untrash(id) {
  const list = trashList(), back = [], stay = [];
  for (const t of list) {
    if (t.id !== id || fs.existsSync(t.from)) { stay.push(t); continue; }
    try { await fsp.mkdir(path.dirname(t.from), { recursive: true }); await moveFile(t.to, t.from); back.push(t.file); } catch (e) { stay.push(t); log("undo delete:", e.message); }
  }
  if (back.length) { keepTrash(stay); tell({ type: "files", back }); }
  return { back };
}
/** Files a chat names that aren't there anymore, so the page doesn't show an old copy of them. */
const missing = (items) => [...new Set(items.flatMap((i) => [i.from, ...(i.photos || []), ...(i.files || [])]).filter(Boolean))].filter((f) => !fs.existsSync(f));
/** Close the oldest quiet chats, so only a few engines stay open. */
function trim() {
  const quiet = [...live.values()].filter((c) => !c.busy && !c.queue.length && c !== spare).sort((a, b) => b.used - a.used);
  for (const c of quiet.slice(3)) { live.delete(c.id); c.close(); }
}
const every = new Set(); // each engine that's running, also ones still starting
const held = new Map(); // messages that were waiting in a chat when the engine was quit
let off = false, usualLevel = null, moving = null; // off: the engine was quit, and starts again with the next message
let spare = null; // an engine that's already started, for the next new chat
const warm = () => (spare ||= new Chat());
async function newChat() { const c = warm(); spare = null; await c.ready; c.used = Date.now(); warm(); return c; }
const inTime = (p, ms) => new Promise((ok) => { const t = setTimeout(ok, ms, false); p.then(() => true, () => true).then((v) => { clearTimeout(t); ok(v); }); });
/** Closes one engine. It gets a moment to stop its answer and save it, and is ended if it's stuck. */
async function leave(c) {
  c.leaving = true; if (c.busy) await inTime(c.stop(), 4000);
  if (c.queue.length) held.set(c.id, c.queue);
  const gone = c.close(); if (!(await inTime(gone, 2500))) { c.child.kill("SIGKILL"); await inTime(gone, 3000); }
}
/** Quits every engine, or quits and starts it again. Works on stuck ones too. The chats are files, so they stay. */
async function power(what, id, sure) {
  if (moving) throw new Error("The engine is already stopping or starting."); if (!["quit", "restart", "start"].includes(what)) throw new Error("Not found.");
  const others = [...every].filter((c) => c.busy && c.id !== id).length; if (others && !sure && what !== "start") return { others };
  let open; moving = new Promise((ok) => { open = ok; });
  try {
    const mine = live.get(id), stopped = !!mine?.busy, began = Date.now(); let back = [];
    if (what !== "start") {
      spare = null; await Promise.all([...every].map(leave)); off = true;
      // If the engine was stuck before it saved the chat at all, the message goes back to the box.
      const kept = new Set((await savedChats()).map((s) => s.id));
      if (mine && !kept.has(mine.id)) { back = [...mine.items.filter((i) => i.who === "me").map((i) => ({ text: i.text, photos: i.photos, pastes: i.pastes })), ...(held.get(mine.id) || []).map((q) => ({ text: q.text, photos: q.photos, pastes: q.pastes.map((name) => ({ name, size: 0 })) }))]; held.delete(mine.id); tell({ type: "gone", id: mine.id }); }
      log(`${what}: the engine closed after ${Date.now() - began} ms${stopped ? ", one answer was stopped" : ""}`);
    }
    if (what !== "quit") {
      modelList = null; const c = warm();
      try { await c.ready; await models(); } catch (e) {
        await leave(c); spare = null; off = true; tell({ type: "pi", on: false, again: true }); const bad = brokenIn(e.message); log(`${what}: the engine didn't start:`, e.message);
        throw new Error(`The engine is off, because it couldn't start. ${bad ? `This add-on has a mistake in it: ${bad}` : e.message}`);
      }
      log(`${what}: the engine is on`);
    }
    tell({ type: "pi", on: !off, again: true }); tell({ type: "chats" }); return { on: !off, stopped, back };
  } finally { moving = null; open(); }
}
const brokenIn = (text) => { const f = /Failed to load extension "([^"]+)"/.exec(text)?.[1]; return f && (path.basename(f) === "index.ts" ? path.basename(path.dirname(f)) : path.basename(f)); };
/** A chat straight from its file, to read it while the engine is off. */
async function readChat(id) {
  const s = (await savedChats()).find((x) => x.id === id); if (!s) throw Object.assign(new Error("That chat isn't there anymore."), { code: 404 });
  const e = parseEntries(await fsp.readFile(s.file, "utf8")).filter((x) => x.type !== "session"), last = e.at(-1)?.id;
  const items = itemsFrom(e, last);
  return { id, items, gone: missing(items), busy: false, status: null, model: e.findLast((x) => x.message?.role === "assistant")?.message.model, tokens: usedIn(e, last), next: [], queue: (held.get(id) || []).map(({ id, text, photos, pastes }) => ({ id, text, photos, pastes })) };
}

/** Starts the engine again for one chat, so changed tools, add-ons, models and settings are picked up. The messages stay. */
async function reload(id) {
  const old = id ? await openChat(id) : null; if (old?.busy) { log("reload: not done, that chat is still working"); throw new Error("It's still answering in this chat. Wait for it, or type /restart to stop it and start the engine again."); }
  const began = Date.now(), s = old && (await savedChats()).find((x) => x.id === old.id); let next = null;
  if (old) old.busy = true; // nothing can be sent while it restarts
  try {
    // The new one has to start before the old one goes, so a broken add-on can't take the chat away.
    if (s) { next = new Chat(s.file); await next.ready; if (next.id !== old.id) throw new Error("The engine opened a different chat."); next.name = old.name; next.at = old.at; next.queue = old.queue; }
    const was = spare, fresh = new Chat(); await fresh.ready; spare = fresh; was?.close();
  } catch (e) { if (old) { old.busy = false; live.set(old.id, old); } next?.close(); const broken = brokenIn(e.message); log("reload:", e.message); throw new Error(`It couldn't reload, so nothing changed. ${broken ? `This add-on has a mistake in it: ${broken}` : e.message}`); }
  if (old) { old.busy = false; if (next) old.close(); }
  for (const c of [...live.values()]) if (c !== next && c !== old && c !== spare && !c.busy) { if (c.queue.length) held.set(c.id, c.queue); live.delete(c.id); c.close(); } // other open chats load the changes when they're opened again
  log(`reload: done in ${Date.now() - began} ms${old ? "" : ", no chat open"}`);
  modelList = null; await models();
  const trouble = [...new Set((next || spare).err.split("\n").filter((l) => /failed to load|error:/i.test(l)))].slice(0, 2).join(" ").slice(0, 300);
  if (next) next.items.push({ id: randomUUID(), who: "note", text: trouble ? `Reloaded, but something didn't load: ${trouble}` : "Reloaded. Tools, add-ons, models and settings are up to date." });
  tell({ type: "reloaded", id: old?.id || null }); return { trouble };
}
async function openChat(id) {
  if (live.has(id)) return live.get(id);
  const s = (await savedChats()).find((x) => x.id === id);
  if (!s) throw Object.assign(new Error("That chat isn't there anymore."), { code: 404 });
  const again = live.get(id); if (again) return again;
  opening[id] ||= new Chat(s.file).ready.finally(() => delete opening[id]);
  return opening[id];
}
const opening = {};

// ---------------------------------------------------------------- models
let modelList = null;
async function models() {
  if (modelList) return modelList;
  const c = [...live.values()][0] || await warm().ready;
  const all = (await c.ask({ type: "get_available_models" })).models;
  // Only the models set up by hand in models.json (the ones on the PC), never online ones the engine happens to know about.
  let own = []; try { own = Object.keys(JSON.parse(fs.readFileSync(path.join(DATA, "models.json"), "utf8")).providers); } catch {}
  const mine = all.filter((m) => own.includes(m.provider));
  return (modelList = mine.length ? mine : all);
}
function levelsOf(m) {
  if (!m.reasoning) return [];
  const map = m.thinkingLevelMap || {};
  const all = ["off", "minimal", "low", "medium", "high"].filter((l) => map[l] !== null).concat(["xhigh", "max"].filter((l) => map[l]));
  // Some models can't switch thinking off; there "off" is only another name for a higher level.
  return all.filter((l) => l !== "off" || !map.off || !all.some((o) => o !== "off" && (map[o] || o) === map.off));
}
const TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".flac": "audio/flac" };

// ---------------------------------------------------------------- is the PC on?
let pc = { state: "checking" }, loaded = [];
async function checkPc() {
  const get = async (u) => { try { const r = await fetch(u, { signal: AbortSignal.timeout(5000) }); return r.ok ? await r.json().catch(() => ({})) : {}; } catch { return null; } };
  const list = await models().catch(() => []);
  const base = (list.find((m) => m.id === settings.model) || list.find((m) => /desktop|100\.|localhost|127\./.test(m.baseUrl || "")))?.baseUrl;
  const comfy = CONFIG.comfyUrl || null;
  const [run, queue] = await Promise.all([base ? Promise.all((CONFIG.swaps?.length ? CONFIG.swaps : [new URL(base).origin]).map((u) => get(u.replace(/\/+$/, "") + "/running"))).then((l) => l.some(Boolean) ? { running: l.flatMap((r) => r?.running || []) } : null) : null, comfy ? get(comfy.replace(/\/+$/, "") + "/queue") : null]);
  loaded = (run?.running || []).map((m) => ({ model: m.model, state: m.state }));
  const jobs = queue?.queue_running?.length || 0;
  const next = jobs ? "making" : run?.running?.some?.((m) => m.state === "starting") ? "loading" : run && (queue || !comfy) ? "on" : run ? "nopics" : queue ? "nochat" : "off";
  if (next !== pc.state) { pc = { state: next }; tell({ type: "pc", ...pc }); }
}
let checking = null;
const tick = () => (checking ||= checkPc().catch((e) => log("PC check:", e.message)).finally(() => { checking = null; }));
setInterval(() => { if (pages.size) { tick(); checkPlaces(); } }, 10000).unref();

// ---------------------------------------------------------------- how hard the PC is working. Only looked up while a page shows it, and shared by all pages.
const cores = () => os.cpus().reduce((a, { times: t }) => [a[0] + t.idle, a[1] + t.idle + t.user + t.nice + t.sys + t.irq], [0, 0]);
const askGpu = () => new Promise((ok) => execFile("nvidia-smi", ["--query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu,power.draw", "--format=csv,noheader,nounits"], { timeout: 4000, windowsHide: true }, (e, out) => {
  const [name, ...n] = String(out || "").split("\n")[0].split(",").map((x) => x.trim()), [used, total, load, temp, watts] = n.map((x) => Math.round(Number(x)) || 0);
  ok(e || !total ? null : { name, used, total, load, temp, watts });
}));
/** Free memory on a Mac. What macOS calls free leaves out everything it can give back at once, so the bar would always look full. */
const macFree = () => new Promise((ok) => execFile("vm_stat", { timeout: 4000 }, (e, out) => {
  const page = Number(/page size of (\d+)/.exec(out)?.[1]), n = (k) => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(out)?.[1]) || 0;
  ok(e || !page ? os.freemem() : page * (n("Pages free") + n("Pages inactive") + n("Pages speculative") + n("Pages purgeable")));
}));
let stats = { at: 0, ask: null };
function pcStats() {
  if (Date.now() - stats.at < 2500) return stats.ask;
  const ask = (async () => {
    const a = cores(), [gpu, free] = await Promise.all([MAC ? null : askGpu(), MAC ? macFree() : os.freemem(), new Promise((ok) => setTimeout(ok, 250))]), b = cores(), mb = 1024 * 1024;
    return { gpu, cpu: Math.round(100 * (1 - (b[0] - a[0]) / Math.max(b[1] - a[1], 1))), mem: { used: Math.round(Math.max(os.totalmem() - free, 0) / mb), total: Math.round(os.totalmem() / mb) } };
  })();
  stats = { at: Date.now(), ask }; return ask;
}

// ---------------------------------------------------------------- photos and videos
async function savePhoto(name, data) {
  const dir = path.join(WORK, "photos");
  await fsp.mkdir(dir, { recursive: true });
  let { name: base, ext } = path.parse(path.basename(name || "photo"));
  base = base.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 60) || "photo"; ext = ext.toLowerCase();
  if (!/^image\//.test(TYPES[ext] || "")) throw new Error("Use a JPG, PNG, WebP or GIF photo."); // an iPhone turns its own photos into JPG when it adds them
  const free = (e) => { for (let i = 1; ; i++) { const f = path.join(dir, `${base}${i > 1 ? `-${i}` : ""}${e}`); if (!fs.existsSync(f)) return f; } };
  const f = free(ext); await fsp.writeFile(f, data, { flag: "wx" }); return f;
}
const BIGGEST = 2 * 1024 ** 3;
/** A video can be big, so it goes straight to the disk instead of into memory first. */
async function saveVideo(name, req) {
  const tooBig = () => Object.assign(new Error("That video is too big. The most is 2 GB."), { code: 413 });
  if (Number(req.headers["content-length"]) > BIGGEST) throw tooBig();
  const dir = path.join(WORK, "videos"); await fsp.mkdir(dir, { recursive: true });
  let { name: base, ext } = path.parse(path.basename(name || "video"));
  base = base.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 60) || "video"; ext = ext.toLowerCase();
  if (!CLIP.test(ext)) throw new Error("Use an MP4, MOV or WebM video.");
  const part = path.join(dir, `.${randomUUID()}.part`);
  try {
    let n = 0;
    await pipeline(req, async function* (from) { for await (const d of from) { n += d.length; if (n > BIGGEST) throw tooBig(); yield d; } }, fs.createWriteStream(part, { flags: "wx" }));
    if (!n || (req.headers["content-length"] && n !== Number(req.headers["content-length"]))) throw new Error("The video didn't arrive whole. Try adding it again.");
    for (let i = 1; ; i++) { const f = path.join(dir, `${base}${i > 1 ? `-${i}` : ""}${ext}`); if (!fs.existsSync(f)) { await fsp.rename(part, f); return f; } }
  } finally { await fsp.rm(part, { force: true }); }
}
function mayShow(p) {
  if (!p || !path.isAbsolute(p) || !TYPES[path.extname(p).toLowerCase()]) return null;
  let real; try { real = fs.realpathSync(p); } catch { return null; }
  if (OFF_LIMITS.test(real) || !TYPES[path.extname(real).toLowerCase()]) return null;
  return real.startsWith(WORK + path.sep) || seenFiles.has(p) ? real : null;
}
function sendFile(req, res, file, download) {
  const st = fs.statSync(file), head = { "Content-Type": TYPES[path.extname(file).toLowerCase()], "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600" };
  if (download) head["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  let a = 0, b = st.size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) { a = Number(m[1]); if (m[2]) b = Math.min(Number(m[2]), b); } else a = Math.max(0, st.size - Number(m[2]));
    if (a > b) { res.writeHead(416, { "Content-Range": `bytes */${st.size}` }); return res.end(); }
    head["Content-Range"] = `bytes ${a}-${b}/${st.size}`;
  }
  res.writeHead(m ? 206 : 200, { ...head, "Content-Length": b - a + 1 });
  if (req.method === "HEAD" || !st.size) return res.end();
  const s = fs.createReadStream(file, { start: a, end: b });
  s.on("error", () => res.destroy()); res.on("close", () => s.destroy()); s.pipe(res);
}

// ---------------------------------------------------------------- web server
// Talking to it: the recording is turned into words on the PC by whisper.cpp, if it's there. Nothing goes online.
const WHISPER = CONFIG.whisper || path.join(DATA, "whisper");
function whisper() {
  const look = (names, dir) => { try { return fs.readdirSync(dir).find((n) => names.test(n)); } catch { return null; } };
  for (const dir of [WHISPER, path.join(WHISPER, "Release")]) { const exe = look(/^whisper-cli(\.exe)?$/i, dir), model = look(/^ggml-.*\.bin$/i, WHISPER); if (exe && model) return { exe: path.join(dir, exe), model: path.join(WHISPER, model) }; }
  return null;
}
async function hear(sound) {
  const w = whisper(); if (!w) throw new Error(`Voice isn't set up on your ${BOX} yet.`);
  if (sound.length < 44 || sound.subarray(0, 4).toString() !== "RIFF") throw new Error("That recording didn't come through.");
  const file = path.join(DATA, `hear-${randomUUID()}.wav`); await fsp.writeFile(file, sound, { mode: 0o600 });
  try {
    const out = await new Promise((ok, no) => execFile(w.exe, ["-m", w.model, "-f", file, "-nt", "-np", "-t", String(Math.min(8, os.cpus().length))], { timeout: 120000, windowsHide: true, maxBuffer: 1 << 20 }, (e, stdout) => e ? no(e) : ok(stdout)));
    // It writes things like [BLANK_AUDIO] or (music) for sounds that aren't words.
    return out.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  } catch (e) { log("voice:", e.message); throw new Error("It couldn't make out the recording."); } finally { fsp.rm(file, { force: true }).catch(() => {}); }
}
const body = (req, max) => new Promise((ok, no) => {
  const parts = []; let n = 0;
  req.on("data", (d) => { n += d.length; if (n > max) { no(Object.assign(new Error("That file is too big."), { code: 413 })); req.destroy(); } else parts.push(d); });
  req.on("end", () => ok(Buffer.concat(parts))); req.on("error", no);
});
const json = (res, data, code = 200) => { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(data)); };
const bring = makeBring({ data: DATA, work: WORK, sessions: SESSIONS, itemsFrom, putAway,
  closeChat: async (id) => { const c = live.get(id); if (c?.busy) return false; if (c) { live.delete(id); await c.close(); } return true; },
  tell, log, settings: () => settings, saveSettings: (s) => { settings = s; saveSettings(); tell({ type: "settings", settings }); },
  fetchMac: async (route, query = {}, ms = 30000) => {
    const { url, key } = saved("mac"); if (!key) throw new Error("Connect This Mac first.");
    const to = new URL(route, url); for (const [k, v] of Object.entries(query)) to.searchParams.set(k, v);
    try { return await fetch(to, { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(ms) }); } catch { throw new Error("The Mac didn't answer. Wake it and try again."); }
  } });
const files = makeFiles({ saved, types: TYPES, savePhoto, saveVideo, sendFile, savePaste: (b) => routes["POST /api/paste"](null, b) });
const lock = makeLock({ folder: DATA, port: PORT, origin: ORIGIN, changed: () => { tell({ type: "devices", waiting: lock.waiting() }); shutLocked(); } });
/** Stop sending news to pages whose device was locked or removed. */
const shutLocked = () => { for (const [r, d] of pages) if (!lock.isOpen(d)) r.end(); };
setInterval(shutLocked, 10000).unref();
const FILES = { "/app.js": "text/javascript; charset=utf-8", "/gate.js": "text/javascript; charset=utf-8", "/icon.png": "image/png", "/inter.woff2": "font/woff2", "/app.webmanifest": "application/manifest+json" };
const view = (c) => ({ id: c.id, items: c.items, gone: missing(c.items), busy: c.busy, status: c.status || null, model: c.model?.id, tokens: c.tokens || null, speed: c.speed || null, next: c.next, queue: c.queue.map(({ id, text, photos, pastes }) => ({ id, text, photos, pastes })) });
const shape = async () => ({ models: (await models()).map((m) => ({ id: m.id, name: m.name, images: !!m.input?.includes("image"), context: m.contextWindow, max: m.maxTokens, levels: levelsOf(m) })), level: off ? usualLevel : (await warm().ready).normal });
const plain = (s) => ({ id: s.id, title: s.title, at: s.at, busy: !!s.busy });

const routes = {
  "GET /api/start": async () => ({ chats: (await listChats()).map(plain), settings, pc, awake, waiting: lock.waiting(), voice: !!whisper(), places: Object.fromEntries(Object.keys(PLACES).map((p) => [p, { url: saved(p).url || PLACES[p].url, saved: p === HOST || !!saved(p).key }])), host: HOST, name: CONFIG.name || "",
    ...(await shape()), pi: !off, model: settings.model || (off ? modelList?.[0]?.id : (await warm().ready).model?.id) }),
  "GET /api/stats": async () => ({ ...(await pcStats()), loaded }),
  "POST /api/pi": async (_, b) => power(b.do, String(b.chat || ""), !!b.sure),
  "GET /api/chats": async (q) => ({ chats: (await listChats(q.get("find"))).map(plain) }),
  "GET /api/library": async () => ({ files: (await listChats()).flatMap((s) => [...new Set(s.files)].reverse().filter(mayShow).map((file) => ({ file, chat: s.id }))) }),
  "POST /api/trash": async (_, b) => { const f = (Array.isArray(b.files) ? b.files : []).map(String); if (!f.length) throw new Error("Pick something first."); return trash(f.slice(0, 1000)); },
  "POST /api/untrash": async (_, b) => untrash(String(b.id)),
  "GET /api/chat": async (q) => { if (off && !live.has(q.get("id"))) return readChat(q.get("id")); const c = await openChat(q.get("id")); c.used = Date.now(); trim(); return view(c); },
  "POST /api/send": async (_, b) => {
    const photos = (b.photos || []).map(String), pastes = (b.pastes || []).map(String), text = String(b.text || "").trim();
    if (!text && !photos.length && !pastes.length) throw new Error("Type a message first.");
    if (!photos.every(mayShow)) throw new Error("One of those photos can't be found.");
    // A space in front sends it as a normal message anyway.
    const word = /^\/([\w:-]+)(\s|$)/.exec(String(b.text || ""))?.[1]; if (word && (PI_COMMANDS.has(word) || word.startsWith("vanta-"))) throw new Error(`/${word} is a command, not a message. Reload this page to use commands.`);
    const c = b.chat ? await openChat(b.chat) : await newChat();
    if (c.busy) {
      if (!pref("queue") || b.back) throw new Error("It's still working on the last message.");
      if (c.queue.length >= 10) throw new Error("There are already 10 messages waiting.");
      pastes.forEach(pasteFile); c.queue.push({ id: randomUUID(), text, photos, pastes, model: b.model }); c.line(); return { id: c.id, queued: true };
    }
    if ("place" in b) setPlace(c.id, b.place);
    if (!b.chat && b.folder) putIn(c.id, String(b.folder));
    if (!b.chat && b.own) setOwn(c.id, b.own);
    c.send(b.model, text, photos, b.chat && b.back ? String(b.back) : null, pastes).catch((e) => log("send:", e.message));
    return { id: c.id };
  },
  "POST /api/queue": async (_, b) => { if (off && b.remove) { held.set(b.chat, (held.get(b.chat) || []).filter((q) => q.id !== b.remove)); tell({ chat: b.chat, type: "queue", queue: held.get(b.chat) }); return {}; } const c = await openChat(b.chat); if (b.send) c.sendNext(b.send); else { c.queue = c.queue.filter((q) => q.id !== b.remove); c.line(); } return {}; },
  "POST /api/own": async (_, b) => { await openChat(b.chat); setOwn(String(b.chat), b.values); return { settings }; },
  "GET /api/paste": async (q) => { try { return { text: await fsp.readFile(pasteFile(q.get("name")), "utf8") }; } catch { throw new Error("That pasted text isn't there anymore."); } },
  "POST /api/paste": async (_, b) => {
    const text = String(b.text || "").replace(/\r\n/g, "\n"); if (!text.trim()) throw new Error("There's nothing to add."); if (text.length > 2e6) throw new Error("That's too long. The most is 2 million characters.");
    await fsp.mkdir(PASTES, { recursive: true }); const name = randomUUID() + ".txt"; await fsp.writeFile(path.join(PASTES, name), text, { mode: 0o600 });
    const title = String(b.title || "").replace(/["<>\x00-\x1f]/g, "_").trim().slice(0, 120); if (title) await fsp.writeFile(path.join(PASTES, name + ".name"), title, { mode: 0o600 });
    return { name, size: text.length, ...(title ? { title } : {}) };
  },
  // Taking a folder away never touches its chats. They go back to the list.
  "POST /api/folder": async (_, b) => {
    const folders = [...(settings.folders || [])], i = folders.findIndex((f) => f.id === b.id);
    if (b.remove) {
      if (i >= 0) folders.splice(i, 1);
      settings = { ...settings, folders, inFolder: Object.fromEntries(Object.entries(settings.inFolder || {}).filter(([, f]) => f !== b.id)) }; saveSettings(); share(); return { settings };
    }
    const name = line(b.name, 60); if (!name) throw new Error("Give the folder a name.");
    if (folders.some((f) => f.id !== b.id && f.name.toLowerCase() === name.toLowerCase())) throw new Error("You already have a folder with that name.");
    if (i < 0 && folders.length >= 100) throw new Error("That's a lot of folders. Delete one first.");
    const f = { id: i < 0 ? randomUUID() : b.id, name, model: line(b.model, 200) || null, instructions: String(b.instructions || "").trim().slice(0, 8000) };
    if (i < 0) folders.push(f); else folders[i] = f;
    settings = { ...settings, folders }; saveSettings(); share(); return { settings, id: f.id };
  },
  "POST /api/move": async (_, b) => { putIn(String(b.chat), b.folder ? String(b.folder) : null); return { settings }; },
  "POST /api/prompt": async (_, b) => {
    const prompts = [...(settings.prompts || [])], i = prompts.findIndex((p) => p.id === b.id);
    if (b.remove) { if (i >= 0) prompts.splice(i, 1); settings = { ...settings, prompts }; saveSettings(); share(); return { settings }; }
    const name = line(b.name, 40).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""), text = String(b.text || "").trim().slice(0, 20000);
    if (!name) throw new Error("Give it a short name, like weekly-recap."); if (!text) throw new Error("Type the prompt first.");
    if (PI_COMMANDS.has(name) || ["memory", "prompts", "folder", "remember", "chat"].includes(name)) throw new Error(`/${name} is already a command. Pick another name.`);
    if (prompts.some((p) => p.id !== b.id && p.name === name)) throw new Error("You already have a prompt with that name.");
    const p = { id: i < 0 ? randomUUID() : b.id, name, text }; if (i < 0) prompts.push(p); else prompts[i] = p;
    settings = { ...settings, prompts }; saveSettings(); share(); return { settings, id: p.id };
  },
  "GET /api/memory": async () => ({ facts: facts() }),
  "POST /api/memory": async (_, b) => {
    const list = facts();
    if (b.all) keepFacts([]); else if (b.remove) keepFacts(list.filter((f) => f.id !== b.remove));
    else {
      const text = line(b.text, 300); if (!text) throw new Error("Type what it should remember.");
      if (list.length >= 100) throw new Error("Memory is full. Delete something first.");
      if (!list.some((f) => f.text.toLowerCase() === text.toLowerCase())) keepFacts([...list, { id: randomUUID(), text, at: Date.now() }]);
    }
    return { facts: facts() };
  },
  "POST /api/reload": async (_, b) => reload(b.chat ? String(b.chat) : null),
  "GET /api/shape": async () => ({ ...(await shape()), settings }),
  "POST /api/sum": async (_, b) => { await (await openChat(b.chat)).sumUp(b.model, String(b.keep || "").trim().slice(0, 2000)); return {}; },
  "POST /api/copy": async (_, b) => {
    const c = await openChat(b.chat); if (c.busy) throw new Error("It's still working in that chat. Stop it first.");
    const s = (await savedChats()).find((x) => x.id === c.id); if (!s) throw new Error("There's nothing to copy yet.");
    const n = await new Chat(s.file, true).ready; n.name = `${c.name || s.title} (copy)`.slice(-80); await n.ask({ type: "set_session_name", name: n.name }); n.at = Date.now();
    setPlace(n.id, settings.places?.[c.id] || HOST); putIn(n.id, settings.inFolder?.[c.id]); setOwn(n.id, settings.chats?.[c.id]); tell({ type: "chats" }); return { id: n.id };
  },
  "GET /api/about": async (q) => { const c = await openChat(q.get("id")), t = await c.ask({ type: "get_session_stats" }); return { mine: t.userMessages, answers: t.assistantMessages, tools: t.toolCalls, tokens: c.tokens || null, total: t.tokens?.total || 0 }; },
  // Commands that add-ons, saved prompts and skills bring along. the engine itself runs these when they're sent.
  "GET /api/commands": async () => off ? { commands: null } : ({ commands: (await (await warm().ready).ask({ type: "get_commands" })).commands.filter((x) => !PI_COMMANDS.has(x.name) && !x.name.startsWith("vanta-")).map((x) => ({ name: x.name, note: x.description || "" })) }),
  "POST /api/stop": async (_, b) => { const c = live.get(b.chat); const back = c?.queue || []; if (back.length) { c.queue = []; c.line(); } if (c?.busy) await c.stop(); return { back: back.map(({ text, photos, pastes }) => ({ text, photos, pastes })) }; },
  "POST /api/answer": async (_, b) => ({ ok: !!live.get(b.chat)?.answer(b.id, b.cancelled ? { cancelled: true } : typeof b.confirmed === "boolean" ? { confirmed: b.confirmed } : { value: String(b.value) }, String(b.label || "")) }),
  "POST /api/rename": async (_, b) => {
    const name = String(b.name || "").replace(/\s+/g, " ").trim().slice(0, 80); if (!name) throw new Error("Type a name first.");
    const c = await openChat(b.id); await c.ask({ type: "set_session_name", name }); c.name = name; tell({ type: "chats" }); return {};
  },
  "POST /api/delete": async (_, b) => { await dropChat(b.id); tell({ type: "chats" }); return {}; },
  "POST /api/delete-many": async (_, b) => {
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(String))].slice(0, 1000); if (!ids.length) throw new Error("Pick a chat first.");
    const done = [], kept = [];
    for (const id of ids) try { done.push(await dropChat(id)); } catch (e) { kept.push(id); log("delete chat:", e.message); }
    const undo = randomUUID(); undoable.set(undo, done); tell({ type: "chats" });
    return { gone: done.map((w) => w.id), kept, undo };
  },
  "POST /api/undelete": async (_, b) => {
    const done = undoable.get(String(b.undo)) || []; undoable.delete(String(b.undo)); let back = 0;
    for (const w of done) try {
      if (w.to) await fsp.rename(w.to, w.file);
      if (w.place) { const last = settings.place; setPlace(w.id, w.place); settings = { ...settings, place: last }; saveSettings(); }
      if (w.folder) putIn(w.id, w.folder); if (w.own) setOwn(w.id, w.own); back++;
    } catch (e) { log("undo delete chat:", e.message); }
    share(); tell({ type: "chats" }); return { back };
  },
  "GET /api/later": async () => ({ jobs: jobs.map(({ id, text, photos, pastes, state, chat, note, made, added, ended }) => ({ id, text, photos, pastes: pastes.length, state, chat, note, made, added, ended })) }),
  "POST /api/later": async (_, b) => {
    const j = jobs.find((x) => x.id === b.id);
    if (b.do === "add") {
      const photos = (b.photos || []).map(String), pastes = (b.pastes || []).map(String), text = String(b.text || "").trim();
      if (!text && !photos.length && !pastes.length) throw new Error("Type what it should make first.");
      if (!photos.every(mayShow)) throw new Error("One of those files can't be found.");
      if (/^\/[\w:-]+(\s|$)/.test(String(b.text || ""))) throw new Error("Commands can't go in the queue.");
      if (left() >= 100) throw new Error("The queue is full.");
      pastes.forEach(pasteFile);
      jobs.push({ id: randomUUID(), state: "waiting", text, photos, pastes, model: b.model, place: b.place, folder: b.folder ? String(b.folder) : null, added: Date.now() });
    } else if (b.do === "remove" && j && j.state !== "making") jobs.splice(jobs.indexOf(j), 1);
    else if (b.do === "retry" && j?.state === "failed") { j.state = "waiting"; j.note = ""; delete j.chat; jobs.splice(jobs.indexOf(j), 1); jobs.push(j); }
    else if (b.do === "clear") jobs = jobs.filter((x) => x.state === "waiting" || x.state === "making");
    keepJobs(); setTimeout(nextJob, 300); return { left: left() };
  },
  "GET /api/deleted": async () => ({ chats: (await deletedChats()).map(({ key, title, gone }) => ({ key, title, gone })) }),
  "POST /api/restore": async (_, b) => restoreChats((Array.isArray(b.keys) ? b.keys : []).map(String).slice(0, 5000)),
  "GET /api/bring": async () => ({ ...bring.state() }),
  "POST /api/bring": async (_, b) => { if (b.look) return bring.look(); if (b.undo) return bring.undo(); bring.run(); return {}; },
  "GET /api/awake": async () => ({ awake: await checkPlaces() }),
  "POST /api/place": async (_, b) => {
    const p = PLACES[b.place] ? b.place : HOST, old = saved(p);
    if (b.remove) { await fsp.rm(keyFile(p), { force: true }); await checkPlaces(); return { url: PLACES[p].url, saved: false }; }
    let url; try { url = new URL(String(b.url).trim()); } catch { throw new Error("That address doesn't look right."); }
    if (!safeUrl(url)) throw new Error("The address has to start with https:// or be a Tailscale address (100.…)");
    const next = { url: url.origin, key: String(b.key || "").trim() || (old.url === url.origin ? old.key : "") };
    if (!next.key) throw new Error("Paste the key first.");
    await tryPlace(p, next);
    fs.writeFileSync(keyFile(p) + ".part", JSON.stringify(next), { mode: 0o600 }); fs.renameSync(keyFile(p) + ".part", keyFile(p));
    await checkPlaces(); return { url: next.url, saved: true };
  },
  "POST /api/settings": async (_, b) => {
    const next = { ...settings, models: { ...settings.models } };
    for (const k of ["tone", "model", "alerts", "memory"]) if (k in b) next[k] = b[k];
    for (const [k, was] of Object.entries(START)) if (k in b && typeof b[k] === typeof was && (!CHOICES[k] || CHOICES[k].includes(b[k]))) next[k] = k === "instructions" ? b[k].slice(0, 8000) : b[k];
    if (b.id && b.values && typeof b.values === "object") next.models[b.id] = b.values;
    settings = next; saveSettings(); share(); return { settings };
  },
};

// ---------------------------------------------------------------- updates (update.mjs looks and downloads, start.mjs swaps the files)
const update = makeUpdate({ root: path.join(HERE, ".."), data: DATA, port: PORT, on: () => pref("updates"), tell, log,
  blocked: () => moving || starting || [...every].some((c) => c.busy || c.queue.length) || [...held.values()].some((q) => q.length) ? "Vanta is still working on something. Wait until it's done, then try again." : "",
  leave: async () => { await inTime(Promise.all([...every].map(leave)), 10000); process.exit(0); } });
process.on("disconnect", () => quit()); // start.mjs is gone, so its window was closed

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN);
  res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Referrer-Policy", "no-referrer");
  try {
    if (url.pathname === "/ping") return json(res, { app: "vanta" });
    // Only our own address and our own pages.
    const from = [ORIGIN, `http://localhost:${PORT}`].find((o) => new URL(o).host === req.headers.host); // this PC itself may always use localhost
    if (!from) return json(res, { error: "Not allowed." }, 403);
    if (req.headers.origin ? req.headers.origin !== from : req.method === "POST") return json(res, { error: "Not allowed." }, 403);
    // The empty page holds nothing private. Chats and files are only sent after the checks below.
    if (url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
      return res.end(inOurWords(fs.readFileSync(path.join(HERE, "index.html"), "utf8")));
    }
    if (FILES[url.pathname]) { res.writeHead(200, { "Content-Type": FILES[url.pathname], "Cache-Control": url.pathname.endsWith(".woff2") ? "max-age=604800" : "no-store" }); const file = fs.readFileSync(path.join(HERE, url.pathname)); return res.end(url.pathname.endsWith(".js") ? inOurWords(file.toString("utf8")) : file); }
    const me = lock.who(req), door = lock.routes[`${req.method} ${url.pathname}`];
    if (door) {
      const r = await door(me, req.method === "POST" ? JSON.parse((await body(req, 65536)).toString() || "{}") : null);
      if (r.cookie) res.setHeader("Set-Cookie", r.cookie);
      if (lock.isOpen(me)) lock.used(me);
      return json(res, r.data);
    }
    if (!lock.isOpen(me)) return json(res, { error: "Locked." }, 423);
    if (url.pathname !== "/media" && url.pathname !== "/api/stats") lock.used(me); // looking at the numbers doesn't keep a device unlocked
    if (url.pathname === "/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" }); res.write(`: hi\n\ndata: ${JSON.stringify({ type: "version", version: update.version })}\n\n`);
      pages.set(res, me); tick(); checkPlaces(); const beat = setInterval(() => res.write(": .\n\n"), 25000);
      return res.on("close", () => { clearInterval(beat); pages.delete(res); });
    }
    if (url.pathname === "/export" && req.method === "GET") {
      const c = await openChat(url.searchParams.get("id")), f = path.join(DATA, `export-${randomUUID()}.html`);
      try {
        await c.ask({ type: "export_html", outputPath: f }, 60000);
        const name = titleOf(c.name, c.items).replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 60) || "chat";
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.html` });
        return res.end(await fsp.readFile(f));
      } finally { await fsp.rm(f, { force: true }); }
    }
    if (url.pathname === "/media" && (req.method === "GET" || req.method === "HEAD")) {
      const f = mayShow(url.searchParams.get("path"));
      const side = Number(url.searchParams.get("small")), s = f && side ? await little.small(f, side) : null;
      if (f && side && !s && /^video/.test(TYPES[path.extname(f).toLowerCase()])) return json(res, { error: "There's no still of this video." }, 404);
      return f ? sendFile(req, res, s || f, !s && url.searchParams.has("save")) : json(res, { error: "That file isn't there." }, 404);
    }
    if (url.pathname === "/file" && req.method === "GET") return await files.send(req, res, url.searchParams.get("pass"), url.searchParams.has("save"), me);
    if (url.pathname === "/api/files" && req.method === "POST") return json(res, await files.run(JSON.parse((await body(req, 65536)).toString() || "{}"), me));
    if (url.pathname === "/api/video" && req.method === "POST") return json(res, { path: await saveVideo(decodeURIComponent(req.headers["x-name"] || ""), req) });
    if (url.pathname === "/api/hear" && req.method === "POST") return json(res, { text: await hear(await body(req, 8 * 1024 * 1024)) });
    if (url.pathname === "/api/photo" && req.method === "POST") return json(res, { path: await savePhoto(decodeURIComponent(req.headers["x-name"] || ""), await body(req, 60 * 1024 * 1024)) });
    if (url.pathname === "/api/update") return json(res, await update.web(req, req.method === "POST" ? JSON.parse((await body(req, 65536)).toString() || "{}") : null));
    const run = routes[`${req.method} ${url.pathname}`];
    if (!run) return json(res, { error: "Not found." }, 404);
    if (moving && !/^\/api\/(pi|stop|answer|stats)$/.test(url.pathname)) await moving; // the engine is stopping or starting
    json(res, await run(url.searchParams, req.method === "POST" ? JSON.parse((await body(req, (url.pathname === "/api/paste" ? 14 : 2) * 1024 * 1024)).toString() || "{}") : null));
  } catch (e) { if (!res.headersSent) json(res, { error: e.message }, e.code >= 400 && e.code < 600 ? e.code : 400); else res.destroy(); }
});

let closing = false;
function quit() {
  if (closing) return; closing = true;
  for (const c of every) c.close();
  server.close(); setTimeout(() => process.exit(0), 5500);
}
process.on("SIGTERM", quit); process.on("SIGINT", quit); if (MAC) process.on("SIGHUP", quit); // a Terminal window that closes
server.on("error", (e) => { log(e.code === "EADDRINUSE" ? `Port ${PORT} is already used.` : e.message); process.exit(1); });
server.requestTimeout = 60 * 60000; // a long video over a phone connection takes more than the usual five minutes
server.listen(PORT, "127.0.0.1", () => { log(`Vanta is on at ${ORIGIN}`); const code = path.join(DATA, "setup.key.txt"); if (process.stdout.isTTY && fs.existsSync(code)) console.log(`\n  Setup code for your first device: ${fs.readFileSync(code, "utf8")}\n`); warm().ready.then(() => process.send?.({ vanta: "ready" }), (e) => { log(e.message); process.send?.({ vanta: "no" }); }); });
