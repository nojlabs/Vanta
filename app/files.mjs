// The Files panel: looking at files on the PC and the Mac, or only on the Mac when Vanta runs there. It can only look, copy into a chat and download. Nothing here changes a file.
// Names that look private ask first, and that's decided here, not on the page: without a yes the page gets nothing.
import fs from "node:fs"; import fsp from "node:fs/promises"; import path from "node:path"; import os from "node:os";
import { randomUUID } from "node:crypto"; import { Readable } from "node:stream"; import { pipeline } from "node:stream/promises";
import { here } from "../engine/here.mjs"; import { PRIVATE } from "../engine/private.mjs"; import { HOST, MAC } from "../engine/host.mjs";
const MOST = 1000, READ = 20e6, SHOW = 200000, WIN = process.platform === "win32";
const HIDE = /^(\.|\$|~\$|ntuser\.|desktop\.ini$|thumbs\.db$|icon\r$)|^(system volume information|pagefile\.sys|hiberfil\.sys|swapfile\.sys|dumpstack\.log.*)$/i;
const fail = (m) => { throw new Error(m); };
const DENIED = MAC ? "macOS doesn't allow that. To allow it, open System Settings, Privacy & Security, Files and Folders, and turn it on for Terminal." : "Windows doesn't allow that.";
const own = (place) => place === HOST; // the computer Vanta runs on
export function makeFiles({ saved, types, savePhoto, saveVideo, savePaste, sendFile }) {
  const passes = new Map(); // a file the person opened, for a while and only for that device
  const how = (place) => place === "mac" ? path.posix : WIN ? path.win32 : path.posix;
  const kindOf = (name) => (types[path.extname(name).toLowerCase()] || "").split("/")[0] || null;
  /** Asks the Mac, or the PC through its Open Terminal, or straight from here. */
  async function ask(place, route, query, ms = 60000) {
    const { url, key } = saved(place);
    if (!own(place) && !key) fail("Connect your Mac first, in Settings under Files.");
    if (!own(place) || key && route === "/files/read") { // this computer's own Open Terminal can also read PDF and Word files
      const to = new URL(route, url); for (const [k, v] of Object.entries(query)) if (v !== undefined) to.searchParams.set(k, v);
      let r; try { r = await fetch(to, { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(ms) }); } catch { if (!own(place)) fail("Your Mac didn't answer. Wake it and try again."); }
      if (r?.ok) return r;
      if (r && !own(place)) { const e = await r.json().catch(() => ({})); fail(r.status === 401 ? "Your Mac didn't accept the key." : r.status === 415 ? "415" : r.status === 403 ? "Your Mac doesn't allow that." : typeof e.detail === "string" ? e.detail : `Your Mac answered with error ${r.status}.`); }
      if (r?.status === 415) fail("415");
    }
    return here(route, { query });
  }
  /** The full path, and where it really is, so a shortcut or a short name can't hide a private one. */
  function where(place, p) {
    const x = how(place); if (typeof p !== "string" || !p || p.includes("\0") || !x.isAbsolute(p)) fail("That isn't there.");
    const full = x.normalize(p); if (place === "pc" && WIN && !/^[a-z]:\\/i.test(full)) fail("Only files on this PC can be opened.");
    let real = full; if (own(place)) { try { real = fs.realpathSync.native(full); } catch (e) { fail(e.code === "ENOENT" ? "That isn't there anymore." : DENIED); } if (WIN && !/^[a-z]:\\/i.test(real)) fail("Only files on this PC can be opened."); }
    return { full, real, asks: PRIVATE.test(full) || PRIVATE.test(real) };
  }
  /** A yes to a folder covers what's inside it, except things that look private by their own name. The page forgets it when the panel closes. */
  function covered(place, at, within) {
    if (typeof within !== "string" || !within) return false; const x = how(place), top = where(place, within);
    const rest = (p, t) => { const r = x.relative(t, p); return r && !r.startsWith("..") && !x.isAbsolute(r) ? x.sep + r : null; }, a = rest(at.full, top.full), b = rest(at.real, top.real);
    return !!a && !!b && !PRIVATE.test(a) && !PRIVATE.test(b);
  }
  async function list(place, p, sure, within) {
    const x = how(place);
    if (!p && place === "pc" && WIN) { // the PC starts with the person's own folder and the drives
      const drives = []; for (let c = 67; c < 91; c++) { const d = String.fromCharCode(c) + ":\\"; if (fs.existsSync(d)) drives.push({ name: d.slice(0, 2), path: d, folder: true }); }
      return { entries: [{ name: path.basename(os.homedir()), path: os.homedir(), folder: true }, ...drives] };
    }
    const at = p ? where(place, p) : null; if (at?.asks && !sure && !(sure = covered(place, at, within))) return { asks: true, name: x.basename(at.full) };
    const r = await (await ask(place, "/files/list", { directory: at?.full || "." })).json(), dir = r.dir, home = MAC && own(place) && dir === os.homedir();
    if (PRIVATE.test(dir) && !sure) return { asks: true, name: x.basename(dir) };
    const all = r.entries.filter((e) => !HIDE.test(e.name) && !(home && e.name === "Library")).map((e) => { const full = x.join(dir, e.name); return { name: e.name, path: full, ...(e.type === "directory" ? { folder: true } : { size: e.size ?? null }), ...(PRIVATE.test(x.sep + e.name) ? { asks: true } : {}) }; });
    all.sort((a, b) => !!b.folder - !!a.folder || a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }));
    return { entries: all.slice(0, MOST), ...(all.length > MOST ? { more: all.length - MOST } : {}) };
  }
  const read = async (place, p, lines) => { const r = await ask(place, "/files/read", { path: p, ...(lines ? { start_line: 1, end_line: lines } : {}) }); if (!(r.headers.get("content-type") || "").includes("json")) { await r.body?.cancel(); fail("415"); } const j = await r.json(); return { text: String(j.content ?? ""), lines: j.total_lines }; };
  const sizeAt = async (place, at, hint) => own(place) ? (await fsp.stat(at.real)).size : Number(hint) || 0;
  async function open(place, p, sure, hint, me, within) {
    const at = where(place, p), name = how(place).basename(at.full); if (at.asks && !sure && !covered(place, at, within)) return { asks: true, name };
    if (own(place) && !(await fsp.stat(at.real)).isFile()) fail("That isn't a file.");
    const size = await sizeAt(place, at, hint), media = kindOf(name), out = { name, size, kind: media || "other" };
    if (!media && size <= READ) try { const t = await read(place, at.full, 4000); out.kind = "text"; out.text = t.text.slice(0, SHOW); out.cut = t.text.length > SHOW || t.lines > 4000; } catch (e) { if (e.message !== "415" && !/isn't text/.test(e.message)) throw e; }
    if (!own(place) && (media === "video" || media === "audio")) out.far = true; // these play once they're copied
    for (const [k, v] of passes) if (Date.now() - v.at > 3600000 || passes.size > 500) passes.delete(k);
    const pass = randomUUID(); passes.set(pass, { place, path: at.full, name, size, me: me.id, at: Date.now() });
    return { ...out, pass };
  }
  const holds = (pass, me) => { const h = passes.get(String(pass)); if (!h || h.me !== me.id || Date.now() - h.at > 3600000) fail("Open that file again first."); return h; };
  const bytes = async (h) => { const r = await ask(h.place, "/files/view", { path: h.path }, 600000); return { r, length: Number(r.headers.get("content-length")) || null }; };
  async function add(pass, me) {
    const h = holds(pass, me), kind = kindOf(h.name);
    if (kind === "image") { if (h.size > 60e6) fail("That picture is too big. The most is 60 MB."); return { file: await savePhoto(h.name, Buffer.from(await (await bytes(h)).r.arrayBuffer())) }; }
    if (/\.(mp4|webm|mov)$/i.test(h.name)) { const { r, length } = await bytes(h); return { file: await saveVideo(h.name, Object.assign(Readable.fromWeb(r.body), { headers: length ? { "content-length": String(length) } : {} })) }; }
    if (kind || h.size > READ) fail("Vanta can't use that kind of file in a chat.");
    let t; try { t = (await read(h.place, h.path)).text; } catch (e) { fail(e.message === "415" || /isn't text/.test(e.message) ? "Vanta can't use that kind of file in a chat." : e.message); }
    return { paste: await savePaste({ text: t, title: h.name }) };
  }
  /** Sends a file the person opened: pictures and videos to look at, anything else only as a download. */
  async function send(req, res, pass, save, me) {
    const h = holds(pass, me), type = types[path.extname(h.name).toLowerCase()], down = save || !type;
    if (own(h.place) && type) return sendFile(req, res, fs.realpathSync.native(h.path), down);
    const { r, length } = await bytes(h);
    res.writeHead(200, { "Content-Type": type || "application/octet-stream", "Cache-Control": "private, no-store", ...(length ? { "Content-Length": length } : {}), ...(down ? { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(h.name)}` } : {}) });
    await pipeline(Readable.fromWeb(r.body), res).catch(() => res.destroy());
  }
  async function run(b, me) {
    const place = MAC || b.place === "mac" ? "mac" : "pc", sure = b.sure === true;
    try { return b.do === "list" ? await list(place, b.path, sure, b.within) : b.do === "open" ? await open(place, b.path, sure, b.size, me, b.within) : b.do === "add" ? await add(b.pass, me) : fail("Not found."); }
    catch (e) { if (["EACCES", "EPERM"].includes(e.code)) fail(DENIED); if (e.code === "ENOENT") fail("That isn't there anymore."); throw e; }
  }
  return { run, send };
}
