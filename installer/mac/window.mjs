// The Mac installer's window: a page in your own browser that only this Mac can open. It asks, shows the plan, and lets installer/mac.mjs do the work.
// It downloads nothing before you press Install. Closing the page changes nothing, closing the Terminal window stops it.
import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path'; import { randomBytes } from 'node:crypto'; import { spawn, spawnSync } from 'node:child_process';
import { look, pick, planText, folderFault } from '../mac.mjs'; import ENGINE from '../engines/strata.mjs'; import { load } from '../setup.mjs';
const ROOT = path.resolve(import.meta.dirname, '..', '..'), HOME = os.homedir(), key = randomBytes(24).toString('hex'), page = fs.readFileSync(path.join(import.meta.dirname, 'window.html'), 'utf8');
let work = null, folder = '', done = null;

const full = (t) => { t = String(t || '').trim().replace(/^~(?=\/|$)/, HOME); return t.length > 1 ? t.replace(/\/+$/, '') : t; };
function clear() { if (work?.talk) fs.rmSync(work.talk, { recursive: true, force: true }); }
/** Stops the installer and everything it started. What it downloaded stays. */
function stop() { const w = work; if (w && !w.gone) try { process.kill(-w.p.pid, 'SIGTERM'); } catch {} clear(); work = null; }

const does = {
  start: () => { let fault = ''; const mac = look(path.join(HOME, 'Vanta')); try { pick(mac); } catch (e) { fault = e.message; } return { folder: path.join(HOME, 'Vanta'), fault, mac: `${mac.chip || 'This Mac'}, ${mac.memory} GB of memory, macOS ${mac.macos}`, working: !!work && !work.gone, done }; },
  folder: ({ to }) => { to = full(to); const fault = folderFault(to); return fault ? { fault } : { to, free: look(to).disk, here: fs.existsSync(path.join(to, 'local', 'config.json')) }; },
  browse: async ({ to }) => { // macOS's own folder window
    const p = spawn('osascript', ['-e', 'on run a', '-e', 'activate', '-e', 'POSIX path of (choose folder with prompt (item 1 of a))', '-e', 'end run', 'Vanta makes its own folder inside the one you choose.']); let o = ''; p.stdout.on('data', (d) => { o += d; }); const code = await new Promise((ok) => { p.on('exit', ok); p.on('error', () => ok(1)); });
    const f = full(o); return { to: code || !f ? to : /vanta/i.test(path.basename(f)) ? f : path.join(f, 'Vanta') };
  },
  models: ({ to }) => { to = full(to); const fault = folderFault(to); if (fault) throw new Error(fault); const mac = look(to), p = pick(mac); return { to, note: p.note, disk: mac.disk, fits: p.fits.map((m) => { const plan = planText({ mac, model: m, note: p.note }, to), need = ENGINE.ready((...x) => path.join(to, ...x), m) ? 5e9 : plan.need; return { id: m.id, name: m.name, about: m.about, size: m.size, plan: plan.text, need }; }) }; },
  install: ({ to, model }) => {
    if (work && !work.gone) return {}; clear(); done = null; to = full(to); const fault = folderFault(to); if (fault) throw new Error(fault); if (!pick(look(to)).fits.some((m) => m.id === model)) throw new Error('That chat model doesn’t fit this Mac.');
    const talk = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-setup-')); folder = to; fs.writeFileSync(path.join(talk, 'events.jsonl'), '');
    const p = spawn(process.execPath, [path.join(ROOT, 'installer', 'mac.mjs'), '--to', to, '--model', model, '--talk', talk], { cwd: ROOT, detached: true, stdio: 'ignore' }), w = work = { p, talk, gone: false }; p.on('error', () => { w.gone = true; }); p.on('exit', () => { w.gone = true; console.log('  The installer is done with its work. Look at the page.'); }); return {};
  },
  events: ({ from }) => { // everything since the last time
    if (!work) return { events: [], from: 0, gone: true }; const gone = work.gone, all = fs.readFileSync(path.join(work.talk, 'events.jsonl')), end = all.lastIndexOf(10) + 1; from = Math.min(Number(from) || 0, end);
    const events = all.subarray(from, end).toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), f = events.find((x) => x.finished); if (f) done = f; return { events, from: end, gone };
  },
  answer: ({ id, yes, stop: end }) => { if (work) fs.appendFileSync(path.join(work.talk, 'answers.jsonl'), JSON.stringify(end ? { stop: true } : { id, yes: !!yes }) + '\n'); return {}; },
  stop: () => { stop(); return {}; },
  open: () => { if (load(path.join(folder, 'local', 'config.json'))) spawnSync('open', [path.join(folder, 'Start Vanta.command')]); setTimeout(() => leave('Vanta opens in its own window. You can close this one.'), 1000); return {}; },
  connect: () => { spawnSync('open', [path.join(folder, 'Connect my devices.command')]); return {}; },
  close: () => { setTimeout(() => leave('You can close this window.'), 300); return {}; },
};
function leave(say) { stop(); if (say) console.log(`\n  ${say}`); process.exit(0); }

const server = http.createServer(async (q, r) => {
  const say = (code, type, b) => { r.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'" }); r.end(b); };
  if (q.headers.host !== `127.0.0.1:${server.address().port}`) return say(403, 'text/plain', 'No.');
  if (q.method === 'GET' && q.url === '/icon.png') return say(200, 'image/png', fs.readFileSync(path.join(ROOT, 'app', 'icon.png'))); if (q.method === 'GET' && q.url === '/inter.woff2') return say(200, 'font/woff2', fs.readFileSync(path.join(ROOT, 'app', 'inter.woff2')));
  if (q.method === 'GET' && q.url === `/${key}`) return say(200, 'text/html; charset=utf-8', page);
  const what = /^\/do\/(\w+)$/.exec(q.url)?.[1]; if (q.method !== 'POST' || q.headers['x-key'] !== key || !Object.hasOwn(does, what || '')) return say(404, 'text/plain', 'Not found.'); // another page can't know the key
  let b = ''; for await (const d of q) { b += d; if (b.length > 1e5) return q.destroy(); }
  try { say(200, 'application/json', JSON.stringify(await does[what](JSON.parse(b || '{}')))); } catch (e) { say(400, 'application/json', JSON.stringify({ error: e.message })); }
});
server.listen(0, '127.0.0.1', () => { const at = `http://127.0.0.1:${server.address().port}/${key}`; console.log(`  The installer is open in your browser. Keep this window open until it's done.\n  If you don't see it, open this address:\n  ${at}\n`); spawn('open', [at], { stdio: 'ignore' }).on('error', () => {}); });
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => leave(''));
