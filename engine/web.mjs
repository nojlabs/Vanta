// Web search (DuckDuckGo, no account) and reading pages. Pages on this PC or the home network are refused.
import http from "node:http";
import https from "node:https";
import net from "node:net";
import dns from "node:dns";
import zlib from "node:zlib";

const UA = "Vanta/1.0 (personal local chat app)"; // says what it is, no pretending to be a browser
const priv = new net.BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]]) priv.addSubnet(a, n, "ipv4");
/** Only ordinary public addresses. For IPv6 that's 2000::/3 without the ranges that can wrap an IPv4 address. */
export const isPublic = (ip) => {
  if (net.isIPv4(ip)) return !priv.check(ip, "ipv4");
  const x = ip.toLowerCase(); return /^[23]/.test(x) && x.split(":")[0].length === 4 && !/^(2002:|2001:0{0,4}:|2001::)/.test(x);
};
const lookup = (host, o, cb) => dns.lookup(host, { ...o, all: true }, (e, list) => {
  if (e) return cb(e); const ok = list.filter((a) => isPublic(a.address)); if (!ok.length || ok.length !== list.length) return cb(new Error("That address isn't on the public web."));
  o.all ? cb(null, ok) : cb(null, ok[0].address, ok[0].family);
});
const MAX = 3e6;

export function get(url, { signal, hops = 5, guard = true } = {}) {
  return new Promise((ok, no) => {
    let u; try { u = new URL(url); } catch { return no(new Error("That isn't a web address.")); }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return no(new Error("That isn't a web address."));
    const bare = u.hostname.replace(/^\[|\]$/g, ""); if (guard && net.isIP(bare) && !isPublic(bare)) return no(new Error("That address isn't on the public web."));
    const req = (u.protocol === "https:" ? https : http).get(u, { ...(guard ? { lookup } : {}), agent: false, signal, headers: { "User-Agent": UA, Accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.5", "Accept-Language": "en-US,en;q=0.8", "Accept-Encoding": "gzip, deflate, br" } }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location) { r.resume(); clearTimeout(clock); if (!hops) return no(new Error("That page keeps sending visitors on.")); return void get(new URL(r.headers.location, u).href, { signal, hops: hops - 1, guard }).then(ok, no); }
      const type = r.headers["content-type"] || "", enc = r.headers["content-encoding"]; const fail = (e) => { clearTimeout(clock); no(e); };
      if (r.statusCode >= 400) { req.destroy(); return fail(new Error(`The page answered with error ${r.statusCode}.`)); }
      if (type && !/text\/|json|xml/i.test(type)) { req.destroy(); return fail(new Error(`That is not a page with text (${type.split(";")[0]}).`)); }
      const un = enc === "gzip" ? zlib.createGunzip() : enc === "br" ? zlib.createBrotliDecompress() : enc === "deflate" ? zlib.createInflate() : null, s = un ? r.pipe(un) : r, parts = []; let size = 0, over = false;
      const done = () => { if (over) return; over = true; clearTimeout(clock); let cs = /charset=["']?([\w-]+)/i.exec(type)?.[1]; const b = Buffer.concat(parts); cs ||= /<meta[^>]+charset=["']?([\w-]+)/i.exec(b.subarray(0, 2000).toString("latin1"))?.[1]; let t; try { t = new TextDecoder(cs || "utf-8").decode(b); } catch { t = b.toString("utf8"); } ok({ url: u.href, type, text: t }); };
      s.on("data", (d) => { if (over) return; parts.push(d); if ((size += d.length) > MAX) { done(); req.destroy(); } }); s.on("end", done); s.on("error", fail); r.on("error", fail);
    });
    const clock = setTimeout(() => req.destroy(new Error("The page took too long.")), 20000);
    req.on("error", (e) => { clearTimeout(clock); no(e.name === "AbortError" ? e : new Error(/public web|too long/.test(e.message) ? e.message : "The page couldn't be reached.")); });
  });
}
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", middot: "·", copy: "©", deg: "°", euro: "€", pound: "£" };
export const plain = (h) => h.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => { if (e[0] === "#") { const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""; } return NAMED[e.toLowerCase()] ?? m; });
const bare = (h) => plain(h.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
export function pageText(html, base) {
  const title = bare(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || ""), links = [];
  let h = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript|svg|template|iframe|nav|footer|form)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const best = /<(main|article)\b[^>]*>([\s\S]*)<\/\1>/i.exec(h); if (best && bare(best[2]).length > 400) h = best[2]; else h = /<body[^>]*>([\s\S]*)/i.exec(h)?.[1] || h;
  for (const m of h.matchAll(/<a\b[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) { try { const u = new URL(plain(m[1]), base); u.hash = ""; const t = bare(m[2]); if (/^https?:/.test(u.href) && t.length > 2) links.push({ url: u.href, text: t.slice(0, 90) }); } catch {} }
  const text = plain(h.replace(/<br\s*\/?>/gi, "\n").replace(/<li\b[^>]*>/gi, "\n- ").replace(/<h[1-6]\b[^>]*>/gi, "\n\n# ").replace(/<\/t[dh]>/gi, " | ").replace(/<\/?(p|div|section|tr|ul|ol|table|h[1-6]|blockquote|pre|dd|dt)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "")).replace(/[ \t\r\f\v]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { title, text, links };
}
export function results(html) {
  const out = [];
  for (const b of html.split(/<div class="result results_links/).slice(1)) {
    if (/result--ad/.test(b.slice(0, 200))) continue;
    const a = /class="result__a" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(b); if (!a) continue;
    let u; try { u = new URL(plain(a[1]), "https://duckduckgo.com"); const t = u.searchParams.get("uddg"); if (t) u = new URL(t); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || /(^|\.)duckduckgo\.com$/.test(u.hostname)) continue;
    out.push({ url: u.href, title: bare(a[2]), about: bare(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(b)?.[1] || "") }); if (out.length >= 8) break;
  }
  return out;
}
export const SEARCH = process.env.VANTA_SEARCH || "https://html.duckduckgo.com/html/"; // the test points this at its own stand-in
const guard = !process.env.VANTA_SEARCH;
let last = 0, rest = 0; // a pause between searches, and a long one after a robot check
export async function search(q, signal) {
  if (Date.now() < rest) throw new Error("The search site asked for a robot check, so searching is resting for a few minutes. Opening a known page still works.");
  const wait = last + 1500 - Date.now(); last = Math.max(Date.now(), last + 1500); if (wait > 0) await new Promise((ok) => setTimeout(ok, wait));
  const u = new URL(SEARCH); u.searchParams.set("q", q); const r = await get(u.href, { signal, guard }), list = results(r.text);
  if (!list.length && /anomaly|captcha|challenge-form/i.test(r.text)) { rest = Date.now() + 10 * 60000; throw new Error("The search site is asking for a robot check. Try again in 10 minutes."); }
  return list;
}
export async function open(url, signal) {
  const r = await get(url, { signal, guard }); if (!/html/i.test(r.type) && !/^\s*</.test(r.text)) return { url: r.url, title: "", text: r.text, links: [] };
  return { url: r.url, ...pageText(r.text, r.url) };
}
