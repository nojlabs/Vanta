// Files and commands on this computer, for when no other file service is connected. It answers the same requests as Open Terminal.
// It never decides what's allowed: the file tools ask the person first (addons/places.ts).
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn, execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { MAC } from "./host.mjs";
const full = (p) => path.resolve(os.homedir(), String(p || ".").replace(/^~(?=[\\/]|$)/, os.homedir())), jobs = new Map(), SKIP = new Set(["node_modules", ".git", "$RECYCLE.BIN", "System Volume Information", ...(MAC ? ["Library", ".Trash"] : [])]); // a Mac's Library is other apps' own data
const like = (g) => new RegExp(`^${String(g).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\?/g, ".")}$`, "i");
async function* walk(dir, signal, depth = 0) { signal?.throwIfAborted(); let l; try { l = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; } for (const e of l) { const p = path.join(dir, e.name); yield [p, e]; if (e.isDirectory() && depth < 12 && !SKIP.has(e.name)) yield* walk(p, signal, depth + 1); } }
const words = (b) => { const t = b[0] === 0xff && b[1] === 0xfe ? b.toString("utf16le") : b.toString("utf8"); if (t.slice(0, 4000).includes("\0")) throw new Error("That file isn't text."); return t.replace(/^\uFEFF/, ""); };
/** Replaces a file in one step, so a crash never leaves half of it. */
async function put(p, data) { await fsp.mkdir(path.dirname(p), { recursive: true }); let to = p; try { to = await fsp.realpath(p); } catch {} const part = `${to}.${randomUUID().slice(0, 8)}.part`; try { await fsp.writeFile(part, data, { flag: "wx" }); await fsp.rename(part, to); } catch (e) { await fsp.rm(part, { force: true }); throw e; } }
const does = {
  "/files/cwd": () => ({ cwd: os.homedir() }),
  "/files/list": async (q) => { const dir = full(q.directory), l = await fsp.readdir(dir, { withFileTypes: true }); return { dir, entries: await Promise.all(l.slice(0, 1000).map(async (e) => ({ name: e.name, ...(await (async () => { const s = e.isDirectory() ? null : await fsp.stat(path.join(dir, e.name)).catch(() => null); return !s && e.isDirectory() || s?.isDirectory() ? { type: "directory", size: null } : { type: "file", size: s?.size ?? null }; })()) }))) }; },
  "/files/display": async (q) => { const p = full(q.path); return { path: p, exists: fs.existsSync(p) }; },
  "/files/read": async (q) => { const p = full(q.path), s = await fsp.stat(p); if (!s.isFile()) throw new Error("That isn't a file."); if (s.size > 30e6) throw new Error("That file is too big to read."); const b = await fsp.readFile(p); if (/\.(png|jpe?g|webp|gif)$/i.test(p)) return new Response(b, { headers: { "content-type": "image/*" } }); const l = words(b).split("\n"); return { path: p, total_lines: l.length, content: l.slice(Math.max(0, (q.start_line || 1) - 1), q.end_line || undefined).join("\n") }; },
  "/files/view": async (q) => { const b = await fsp.readFile(full(q.path)); return new Response(b, { headers: { "content-length": String(b.length) } }); },
  "/files/write": async (_q, b) => { await put(full(b.path), b.content); return {}; },
  "/files/replace": async (_q, b) => { const p = full(b.path), was = await fsp.readFile(p); let t = words(was); const crlf = t.includes("\r\n"), fit = (s) => crlf ? s.replace(/\r?\n/g, "\r\n") : s; for (const r of b.replacements) { const n = t.split(fit(r.target)).length - 1; if (!r.target || n !== 1) throw new Error(n ? `That text is in the file ${n} times. Use a longer piece.` : "That text isn't in the file."); t = t.replace(fit(r.target), () => fit(r.replacement)); } await put(p, was[0] === 0xff && was[1] === 0xfe ? Buffer.from("\uFEFF" + t, "utf16le") : was[0] === 0xef && was[1] === 0xbb ? "\uFEFF" + t : t); return {}; },
  "/files/glob": async (q, _b, signal) => { const root = full(q.path), ok = like(q.pattern), out = []; for await (const [p, e] of walk(root, signal)) { if (!ok.test(e.name)) continue; if (out.length >= q.max_results) return { path: root, matches: out, truncated: true }; out.push({ path: path.relative(root, p), type: e.isDirectory() ? "directory" : "file" }); } return { path: root, matches: out }; },
  "/files/grep": async (q, _b, signal) => { const root = full(q.path), want = q.query.toLowerCase(), ok = q.include ? like(q.include) : null, out = []; for await (const [p, e] of walk(root, signal)) { if (!e.isFile() || ok && !ok.test(e.name)) continue; let t; try { if ((await fsp.stat(p)).size > 2e6) continue; t = words(await fsp.readFile(p)); } catch { continue; } if (!t.toLowerCase().includes(want)) continue; for (const [i, l] of t.split("\n").entries()) if (l.toLowerCase().includes(want)) { if (out.length >= q.max_results) return { matches: out, truncated: true }; out.push({ file: p, line: i + 1, content: l.slice(0, 2000) }); } } return { matches: out }; },
  "/files/upload": async (q, form) => { const f = form.get("file"), p = path.join(full(q.directory), path.basename(f.name)); await put(p, Buffer.from(await f.arrayBuffer())); return { path: p }; },
  "/execute": async (_q, b) => {
    const cwd = full(b.cwd); if (!fs.existsSync(cwd)) throw new Error("That folder isn't there."); const id = randomUUID(), j = { id, status: "running", out: [], code: null, wake: [] }, win = process.platform === "win32"; jobs.set(id, j);
    j.child = win ? spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${b.command}"`], { cwd, windowsHide: true, windowsVerbatimArguments: true, stdio: ["ignore", "pipe", "pipe"] }) : spawn("/bin/sh", ["-c", b.command], { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const tell = () => j.wake.splice(0).forEach((f) => f()); for (const s of [j.child.stdout, j.child.stderr]) { s.setEncoding("utf8"); s.on("data", (d) => { j.out.push({ data: d }); tell(); }); } j.child.on("error", (e) => { j.out.push({ data: e.message }); j.status = "done"; j.code = 1; tell(); }); j.child.on("close", (c) => { j.status = "done"; j.code = c; tell(); setTimeout(() => jobs.delete(id), 600000).unref(); }); return { id };
  },
};
const end = (j) => new Promise((ok) => { if (j.status !== "running") return ok(); if (process.platform === "win32") execFile("taskkill", ["/pid", String(j.child.pid), "/t", "/f"], { windowsHide: true }, () => ok()); else { try { process.kill(-j.child.pid); } catch {} ok(); } });
/** One request. Answers like fetch would. */
export async function here(route, { query = {}, body, form, method, signal } = {}) {
  const job = /^\/execute\/([\w-]+)(\/status)?$/.exec(route); let r;
  if (job) { const j = jobs.get(job[1]); if (!j) throw new Error("That command isn't there anymore."); if (method === "DELETE") { await end(j); r = {}; } else { const from = Number(query.offset) || 0; if (j.status === "running" && j.out.length <= from) await new Promise((ok, no) => { const t = setTimeout(ok, (query.wait || 0) * 1000); j.wake.push(() => { clearTimeout(t); ok(); }); signal?.addEventListener("abort", () => { clearTimeout(t); no(new Error("Stopped.")); }, { once: true }); }); r = { status: j.status, exit_code: j.code, output: j.out.slice(from), next_offset: j.out.length }; } }
  else { if (!Object.hasOwn(does, route)) throw new Error("Not found."); try { r = await does[route](query, body || form, signal); } catch (e) { throw new Error(e.code === "ENOENT" ? "That isn't there." : e.code === "EACCES" || e.code === "EPERM" ? MAC ? "macOS doesn't allow that. The person can allow Terminal under System Settings, Privacy & Security, Files and Folders." : "Windows doesn't allow that." : e.message); } }
  return r instanceof Response ? r : Response.json(r);
}
process.on("exit", () => { for (const j of jobs.values()) if (j.status === "running") try { j.child.kill(); } catch {} });
