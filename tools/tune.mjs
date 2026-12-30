// Finds the fastest settings for any Strata model on this computer. It uses the graphics card, so nothing else can meanwhile.
// Qwen models: Strata's own tuner. Every other model has its own engine with its own settings, which Strata's tuner doesn't know: those are measured here,
// and only settings that engine really has are tried. What's found is saved but stays off until `on`, and `off` goes back. The model's own files are never touched.
//   node tools/tune.mjs plan|run|on|off|status [model]     run also takes: --minutes 20  --thorough  --exact (only settings that can't change an answer)
// config.json needs: "strata": { "python": "...", "folder": "<the folder with strata.py>", "env": { the same as the server's }, "models": { "<model id>": "<its run settings, .json>" } }
import fs from 'node:fs'; import path from 'node:path'; import net from 'node:net'; import os from 'node:os'; import { spawn } from 'node:child_process'; import { createInterface } from 'node:readline/promises'; import { pathToFileURL } from 'node:url';

/** Asks Strata's own command for something and returns its answer. `say` gets each line of progress. */
export function ask(strata, args, { say, signal } = {}) {
  return new Promise((ok, no) => {
    signal?.throwIfAborted(); const p = spawn(strata.python, [path.join(strata.folder, 'strata.py'), ...args, '--output', 'json'], { cwd: strata.folder, env: { ...process.env, PYTHONUTF8: '1', ...strata.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = '', line = '';
    const end = () => { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(p.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }); else p.kill(); }; signal?.addEventListener('abort', end, { once: true });
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; }); p.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-4000); line += d; const l = line.split(/\r?\n/); line = l.pop(); for (const x of l) if (x.trim()) say?.(x.trim()); });
    p.on('error', (e) => no(new Error(`Strata couldn’t start: ${e.message}`)));
    p.on('close', () => { signal?.removeEventListener('abort', end); if (signal?.aborted) return no(signal.reason); let j; try { j = JSON.parse(out.slice(out.indexOf('{'))); } catch { return no(new Error('Strata gave no answer. ' + err.trim().split('\n').at(-1))); } j.ok === false || j.error ? no(new Error(typeof j.error === 'string' ? j.error : j.error?.message || j.message || 'Strata said no.')) : ok(j); });
  });
}
const how = ({ thorough, exact, minutes } = {}) => ['--mode', thorough ? 'thorough' : 'quick', ...(exact ? [] : ['--allow-small-differences']), ...(minutes ? ['--time', String(minutes)] : [])];
// ---------------------------------------------------------------- models with their own engine
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), write = (f, o) => { fs.writeFileSync(f + '.new', JSON.stringify(o, null, 2)); fs.renameSync(f + '.new', f); }, savedAt = (model) => model.replace(/\.json$/i, '') + '.tuned.json', saved = (model) => fs.existsSync(savedAt(model)) ? read(savedAt(model)) : null;
/** The engine's name if it's one Strata's own tuner doesn't fit, else ''. */
export function ownEngine(model) { let c; try { c = read(model); } catch { return ''; } const n = String(c.exe || '').replace(/^component:/, '').split(/[\\/]/).at(-1).replace(/\.exe$/i, ''); return !n || /^strata(-engine|-q\d.*)?$/.test(n) ? '' : n; }
/** The run settings with one change: flags get a value, true (no value) or null (gone); keys the same. */
export function changed(cfg, { flags = {}, keys = {} }) {
  const c = structuredClone(cfg); c.args = (c.args || []).map(String);
  for (const [f, v] of Object.entries(flags)) { const i = c.args.indexOf(f), wide = i >= 0 && i + 1 < c.args.length && !c.args[i + 1].startsWith('--') ? 2 : 1, put = v === null ? [] : v === true ? [f] : [f, String(v)]; if (i >= 0) c.args.splice(i, wide, ...put); else c.args.push(...put); }
  for (const [k, v] of Object.entries(keys)) if (v === null) delete c[k]; else c[k] = v; return c;
}
const nowSet = (cfg, { flags = {}, keys = {} }) => ({ flags: Object.fromEntries(Object.keys(flags).map((f) => { const a = (cfg.args || []).map(String), i = a.indexOf(f); return [f, i < 0 ? null : i + 1 < a.length && !a[i + 1].startsWith('--') ? a[i + 1] : true]; })), keys: Object.fromEntries(Object.keys(keys).map((k) => [k, cfg[k] ?? null])) });
const both = (a, b) => ({ flags: { ...a?.flags, ...b.flags }, keys: { ...a?.keys, ...b.keys } }), plain = (model) => { const s = saved(model); return s?.on ? changed(read(model), s.on.was) : read(model); };
// Settings that change speed, not what the model knows. For engines that list their settings, with the values they list themselves; `needs` must be in use already.
const LISTED = [['--draft-k', 'Guess %s words ahead', '--draft'], ['--suffix', { 0: 'Don’t guess from words already in the chat', 1: 'Guess from words already in the chat' }], ['--host-selector', { 0: 'Pick each word on the graphics card', 1: 'Pick each word on the processor' }]];
// NemoChonk's engine lists nothing and silently ignores what it doesn't know, so its settings are written down here.
// How many processor threads it uses isn't one of them: it measures the graphics card's connection at every start and picks that itself.
const KNOWN = { 'strata-nemochonk': (c) => [...(c.nemochonk_dmtp5 ? [{ group: 'draft', label: 'Don’t guess words ahead, more room for the model', keys: { nemochonk_dmtp5: null }, flags: { '--dmtp5': null } }] : []), ...[16384, 32768].filter((n) => n < +(nowSet(c, { flags: { '--ctx': 1 } }).flags['--ctx'] || 0)).map((n) => ({ group: 'chat', label: `Keep the last ${n / 1024}k of the chat on the graphics card, the rest in memory`, flags: { '--kv-resident': String(n) } }))] };
async function engineHelp(strata, cfg) {
  if (strata.help) return strata.help(cfg); // the tests' stand-in
  const run = (cmd, args) => new Promise((ok) => { let o = ''; const p = spawn(cmd, args, { cwd: strata.folder, env: { ...process.env, PYTHONUTF8: '1', ...strata.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }), t = setTimeout(() => p.kill(), 20000), end = () => { clearTimeout(t); ok(o); }; for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d) => { o += d; }); p.on('error', end); p.on('close', end); });
  const at = /^EXE (.+)$/m.exec(await run(strata.python, ['-c', 'import sys; sys.path.insert(0, "."); from strata_control import engine_component as e; print("EXE", e.expand(sys.argv[1], full=False))', String(cfg.exe)]))?.[1].trim(); if (!at) throw new Error('This model’s engine isn’t installed.'); return run(at, ['--help']);
}
/** The settings worth trying for this model. Empty when its engine has none. */
export async function tries(strata, model) {
  const cfg = plain(model), name = ownEngine(model); if (KNOWN[name]) return KNOWN[name](cfg);
  const help = await engineHelp(strata, cfg), out = [];
  for (const [flag, label, needs] of LISTED) { const m = new RegExp(`(?:^|[\\s\\[])${flag}\\s+([\\w.]+(?:\\|[\\w.]+)+)`, 'm').exec(help), now = nowSet(cfg, { flags: { [flag]: 1 } }).flags[flag]; if (!m || (needs && !cfg.args.includes(needs))) continue; for (const v of m[1].split('|')) if (/^\d+$/.test(v) && v !== now) out.push({ group: flag, label: typeof label === 'string' ? label.replace('%s', v) : label[v] || `${flag} ${v}`, flags: { [flag]: v } }); }
  return out;
}
const NOTHING = 'This model’s engine sets its own speed, so there’s nothing to tune.', QUESTIONS = ['Write a JavaScript function that groups an array of objects by a key, with a short usage example.', 'Write a 300 word story about a lighthouse keeper.', 'Explain in plain words how a bicycle stays upright, then list five tips for a beginner.'];
/** Starts the model once with these settings, away from the real ones, and measures. */
async function measure(strata, cfg, { signal, tokens = 1500, keep }) {
  signal?.throwIfAborted(); const D = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-tune-')), port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => ok(p)); }); }), U = `http://127.0.0.1:${port}`, file = path.join(D, 'run.json'), log = fs.openSync(path.join(D, 'log.txt'), 'w');
  write(file, { ...cfg, port, log: path.join(D, 'engine.log') });
  const p = spawn(strata.python, [path.join(strata.folder, 'serve', 'server.py'), '--engine', 'strata', '--config', file, '--host', '127.0.0.1', '--port', String(port), '--any-model', '--offline', '--no-api-key'], { cwd: strata.folder, env: { ...process.env, PYTHONUTF8: '1', ...strata.env }, windowsHide: true, stdio: ['ignore', log, log] }); let gone = false; const closed = new Promise((ok) => { p.on('error', () => { gone = true; ok(); }); p.on('close', () => { gone = true; ok(); }); });
  const end = () => { if (gone) return; if (process.platform === 'win32') spawn('taskkill', ['/pid', String(p.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }); else p.kill(); }; signal?.addEventListener('abort', end, { once: true }); const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const get = (u) => fetch(U + u, { signal: AbortSignal.timeout(4000) }).then((r) => r.json()).catch(() => null), say = async (content, max) => { const j = await fetch(U + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'x', max_tokens: max, messages: [{ role: 'user', content }] }), signal: AbortSignal.any([AbortSignal.timeout(240000), ...(signal ? [signal] : [])]) }).then((r) => r.json()), m = j.choices?.[0]?.message; if (!m) throw new Error('no answer'); return { text: (m.reasoning_content || '') + '\n' + (m.content || ''), answer: m.content || '', speed: +j.timings?.predicted_per_second || 0 }; };
  try {
    const until = Date.now() + 300000; let up = false; while (!gone && !signal?.aborted && Date.now() < until && !(up = (await get('/health'))?.status === 'ok' && !!(await get('/v1/models'))?.data)) await wait(500); signal?.throwIfAborted(); if (!up) return { why: 'it didn’t start' };
    if (!/\b42\b/.test((await say('What is 17 + 25? Just the number.', 1200)).answer)) return { why: 'its answers were wrong' };
    const speeds = [], texts = []; for (const q of QUESTIONS) { const r = await say(q, tokens); if (!r.speed) return { why: 'it gave no speed' }; speeds.push(r.speed); texts.push(r.text); }
    return { speeds, texts, speed: Math.exp(speeds.reduce((n, x) => n + Math.log(x), 0) / speeds.length) };
  } catch (e) { if (signal?.aborted) throw signal.reason; return { why: 'it stopped: ' + e.message }; }
  finally { signal?.removeEventListener('abort', end); end(); await Promise.race([closed, wait(15000)]); fs.closeSync(log); await wait(strata.pause ?? 2000); if (keep) try { fs.mkdirSync(path.dirname(keep), { recursive: true }); fs.writeFileSync(keep, ['log.txt', 'engine.log'].map((f) => path.join(D, f)).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n')); } catch {} try { fs.rmSync(D, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} }
}
const round = (n) => Math.round(n * 10) / 10, WIN = 1.03;
async function tuneOwn(strata, model, { say, signal, thorough, exact, minutes }) {
  const list = await tries(strata, model), nothing = (message, outcome, was = null) => ({ better: false, preset: null, was, now: was, faster: 0, same: true, changes: null, message, outcome }); if (!list.length) return nothing(NOTHING, 'nothing_to_tune');
  const logs = model.replace(/\.json$/i, '') + '.tuned-logs'; fs.rmSync(logs, { recursive: true, force: true }); // the engine's own words for each start of the last test
  const cfg = plain(model), t0 = Date.now(), limit = (minutes || (thorough ? 120 : 20)) * 60000, runs = []; let last = 0; const go = async (label, change) => { const t = Date.now(), r = await measure(strata, changed(cfg, change), { signal, tokens: thorough ? 2500 : 1500, keep: path.join(logs, `${String(runs.length + 1).padStart(2, '0')}.log`) }); last = Math.max(last, Date.now() - t); runs.push({ label, log: `${String(runs.length + 1).padStart(2, '0')}.log`, change, speed: r.speed && round(r.speed), speeds: r.speeds?.map(round), why: r.why }); say?.(`${label}: ${r.speed ? `${round(r.speed)} tokens a second` : r.why}`); return r; };
  const a = await go('Your settings now', {}); if (!a.speed) throw new Error(`The model can’t be measured: ${a.why}.`); const b = await go('Your settings again', {}); if (!b.speed) throw new Error(`The model can’t be measured: ${b.why}.`);
  // the first start can be slow, for example while the memory of the model before is still being freed: then a third one decides
  const three = [a, b]; if (Math.max(a.speed, b.speed) > Math.min(a.speed, b.speed) * 1.08) { const c = await go('Your settings once more', {}); if (c.speed) three.push(c); }
  const sorted = three.map((x) => x.speed).sort((x, y) => x - y), steady = JSON.stringify(a.texts) === JSON.stringify(b.texts), base = three.length === 3 ? sorted[1] : Math.sqrt(a.speed * b.speed), equal = (r) => steady && JSON.stringify(r.texts) === JSON.stringify(a.texts); let best = { change: null, speed: sorted.at(-1), labels: [] }, skipped = 0;
  for (const g of new Set(list.map((t) => t.group))) { let top = null; for (const t of list.filter((x) => x.group === g)) { if (Date.now() - t0 + last * 5 > limit) { skipped++; continue; } const change = both(best.change, t), r = await go(t.label, change); if (r.speed && (!exact || equal(r)) && r.speed > best.speed * WIN && r.speed > (top?.speed || 0)) top = { change, speed: r.speed, labels: [...best.labels, t.label] }; } if (top) best = top; }
  const left = skipped ? ` There was no time for ${skipped} of the ${list.length} settings.` : ''; if (!best.change) return { ...nothing('Your settings are already the fastest it found.' + left, 'default_confirmed', round(base)), runs };
  // the winner has to win again, taking turns, so a lucky run doesn't count
  const x = [], y = []; let same = true; for (let i = 0; i < (thorough ? 3 : 2); i++) { const n = await go('Check: the fastest', best.change), o = await go('Check: your settings', {}); if (!n.speed || !o.speed) return { ...nothing('The faster settings didn’t hold up when tried again.' + left, 'inconclusive', round(base)), runs }; x.push(n.speed); y.push(o.speed); same &&= equal(n); }
  const mean = (l) => l.reduce((n, v) => n + v, 0) / l.length, was = mean(y), now = mean(x); if (now < was * WIN || Math.min(...x) <= Math.max(...y) || (exact && !same)) return { ...nothing('Nothing was clearly faster when tried again.' + left, 'inconclusive', round(was)), runs };
  const s = saved(model) || {}; write(savedAt(model), { ...s, at: new Date().toISOString(), found: { change: { flags: best.change.flags, keys: best.change.keys }, labels: best.labels, was: round(was), now: round(now) } });
  return { better: true, preset: savedAt(model), was: round(was), now: round(now), faster: round((now / was - 1) * 100), same, changes: { args: best.change.flags, labels: best.labels }, message: left.trim(), outcome: 'improved', runs };
}
const ownOff = (model) => { const s = saved(model); if (!s?.on) return; write(model, changed(read(model), s.on.was)); write(savedAt(model), { ...s, on: null }); };
const ownOn = (file) => { const s = read(file), model = file.replace(/\.tuned\.json$/i, '.json'); if (!s.found) throw new Error('Nothing has been found yet.'); ownOff(model); const cfg = read(model), was = nowSet(cfg, s.found.change); write(file, { ...s, on: { ...s.found, was } }); write(model, changed(cfg, s.found.change)); };
// ---------------------------------------------------------------- any model
/** What it would try and how long that takes. Doesn't use the graphics card. */
export async function plan(strata, model, o = {}) {
  if (ownEngine(model)) { const l = await tries(strata, model), gb = read(model).args.filter((x) => /\.(gguf|strata)$/i.test(x) && fs.existsSync(x)).reduce((n, f) => n + fs.statSync(f).size, 0) / 1e9; return { tries: l.map((t) => t.label), minutes: l.length ? Math.min(Math.ceil((l.length + (o.thorough ? 8 : 6)) * (45 + gb) / 60), o.minutes || (o.thorough ? 120 : 20)) : 0, why: l.length ? '' : NOTHING }; }
  const { plan: p } = await ask(strata, ['tune', 'auto', model, '--plan', ...how(o)]); return { tries: p.try.map((t) => t.label), minutes: Math.min(p.minutes, p.budget_minutes), why: '' };
}
/** Measures. What it finds is saved but left off: `on` turns it on. */
export async function tune(strata, model, { say, signal, stop = async () => {}, ...o } = {}) {
  await stop(); if (ownEngine(model)) return tuneOwn(strata, model, { say, signal, ...o });
  const before = (await ask(strata, ['presets', 'status', model])).active;
  const { result: r } = await ask(strata, ['tune', 'auto', model, ...how(o)], { say, signal }), better = r.outcome === 'improved' && !!r.preset;
  if (r.preset) { if (before?.id && before.id !== r.preset.id) await ask(strata, ['presets', 'apply', before.id]); else await ask(strata, ['presets', 'off', model]); }
  return { better, preset: r.preset?.id || null, was: r.base?.decode_tok_s ?? null, now: (better ? r.chosen : r.base)?.decode_tok_s ?? null, faster: better ? r.gain_pct : 0, same: r.answers?.class === 'exact', changes: r.settings, message: r.message, outcome: r.outcome };
}
/** From the next time the model loads. */
export const on = async (strata, preset) => /\.tuned\.json$/i.test(preset) ? ownOn(preset) : ask(strata, ['presets', 'apply', preset]);
export const off = async (strata, model) => ownEngine(model) ? ownOff(model) : ask(strata, ['presets', 'off', model]);
/** What's on now: { active: null or { id } }. */
export const status = async (strata, model) => { if (!ownEngine(model)) return ask(strata, ['presets', 'status', model]); const s = saved(model); return { ok: true, active: s?.on ? { id: savedAt(model), ...s.on } : null, found: s?.found || null }; };

/** Is something using the graphics card through Vanta or ComfyUI? */
export async function busy({ swaps = [], comfyUrl = '' }) {
  const get = (u) => fetch(u, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => null);
  for (const u of swaps) if ((await get(u.replace(/\/+$/, '') + '/running'))?.running?.length) return 'A chat model is loaded. Wait until it’s unloaded, or quit it first.';
  if (comfyUrl) { const q = await get(comfyUrl.replace(/\/+$/, '') + '/queue'); if (q && (q.queue_running?.length || q.queue_pending?.length)) return 'ComfyUI is making something. Wait until it’s done.'; }
  return '';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2), at = a.indexOf('--minutes'), minutes = at < 0 ? 0 : +a.splice(at, 2)[1], o = { minutes, thorough: a.includes('--thorough'), exact: a.includes('--exact') }, [what = 'plan', id] = a.filter((x) => !x.startsWith('--'));
  const local = process.env.VANTA_LOCAL || path.join(import.meta.dirname, '..', 'local'), quit = new AbortController(); process.on('SIGINT', () => quit.abort(new Error('Stopped. Your settings weren’t changed.')));
  try {
    const conf = JSON.parse(fs.readFileSync(path.join(local, 'config.json'), 'utf8')), s = conf.strata; if (!s) throw new Error('Strata isn’t set up in config.json.');
    const name = id || Object.keys(s.models)[0], model = s.models[name]; if (!model) throw new Error(`I don’t know the model ${name}. There’s: ${Object.keys(s.models).join(', ')}.`);
    if (what === 'plan') { const p = await plan(s, model, o); console.log(p.tries.length ? `${name}: this would take about ${p.minutes} minutes and try:\n${p.tries.map((t) => '  ' + t).join('\n')}` : `${name}: ${p.why || 'nothing to try, the usual settings are the only ones that fit.'}`); }
    else if (what === 'on') { const f = path.join(local, 'tuned', name + '.json'), p = fs.existsSync(f) && JSON.parse(fs.readFileSync(f, 'utf8')).preset; if (!p) throw new Error('Nothing has been found yet. Use run first.'); await on(s, p); console.log('On, from the next time the model loads.'); }
    else if (what === 'off') { await off(s, model); console.log('Off, from the next time the model loads.'); }
    else if (what === 'status') console.log(JSON.stringify(await status(s, model), null, 2));
    else if (what === 'run') {
      const r = await tune(s, model, { ...o, say: (t) => console.log(t), signal: quit.signal, stop: async () => { const why = await busy(conf); if (why) throw new Error(why); } });
      fs.mkdirSync(path.join(local, 'tuned'), { recursive: true }); fs.writeFileSync(path.join(local, 'tuned', name + '.json'), JSON.stringify({ at: new Date().toISOString(), ...r }, null, 2));
      console.log(r.better ? `Found faster settings: ${r.was} tokens a second before, ${r.now} now (${Math.round(r.faster)}% faster).${r.same ? '' : ' Answers can differ slightly.'} They're not on yet.` : `Nothing was clearly faster. ${r.message || ''}`);
      if (r.better && process.stdin.isTTY) { const rl = createInterface({ input: process.stdin, output: process.stdout }); if (/^\s*y(es)?\s*$/i.test(await rl.question('Use them? Type yes, or press Enter to keep what you have: '))) { await on(s, r.preset); console.log('On, from the next time the model loads.'); } rl.close(); }
    } else throw new Error('Use: node tools/tune.mjs plan|run|on|off|status [model]');
  } catch (e) { console.log(e.message); process.exitCode = 1; }
}
