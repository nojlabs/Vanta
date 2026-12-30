// Finds the fastest settings for one Strata model on this computer, with Strata's own tuner. It uses the graphics card, so nothing else can meanwhile.
// Strata puts saved settings on top of the model's own at every start, so switching them on or off never touches the model's files.
//   node tools/tune.mjs plan|run|on|off|status [model]     run also takes: --minutes 20  --thorough  --exact (only settings that can't change an answer)
// config.json needs: "strata": { "python": "...", "folder": "<the folder with strata.py>", "env": { the same as the server's }, "models": { "<model id>": "<its run settings, .json>" } }
import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { createInterface } from 'node:readline/promises'; import { pathToFileURL } from 'node:url';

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
/** What it would try and how long that takes. Doesn't use the graphics card. */
export async function plan(strata, model, o) { const { plan: p } = await ask(strata, ['tune', 'auto', model, '--plan', ...how(o)]); return { tries: p.try.map((t) => t.label), minutes: Math.min(p.minutes, p.budget_minutes) }; }
/** Measures. What it finds is saved but left off: `on` turns it on. */
export async function tune(strata, model, { say, signal, stop = async () => {}, ...o } = {}) {
  await stop(); const before = (await ask(strata, ['presets', 'status', model])).active;
  const { result: r } = await ask(strata, ['tune', 'auto', model, ...how(o)], { say, signal }), better = r.outcome === 'improved' && !!r.preset;
  if (r.preset) { if (before?.id && before.id !== r.preset.id) await ask(strata, ['presets', 'apply', before.id]); else await ask(strata, ['presets', 'off', model]); }
  return { better, preset: r.preset?.id || null, was: r.base?.decode_tok_s ?? null, now: (better ? r.chosen : r.base)?.decode_tok_s ?? null, faster: better ? r.gain_pct : 0, same: r.answers?.class === 'exact', changes: r.settings, message: r.message, outcome: r.outcome };
}
/** From the next time the model loads. */
export const on = (strata, preset) => ask(strata, ['presets', 'apply', preset]);
export const off = (strata, model) => ask(strata, ['presets', 'off', model]);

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
    if (what === 'plan') { const p = await plan(s, model, o); console.log(`${name}: this would take about ${p.minutes} minutes and try:\n${p.tries.map((t) => '  ' + t).join('\n') || '  nothing, the usual settings are the only ones that fit'}`); }
    else if (what === 'on') { const f = path.join(local, 'tuned', name + '.json'), p = fs.existsSync(f) && JSON.parse(fs.readFileSync(f, 'utf8')).preset; if (!p) throw new Error('Nothing has been found yet. Use run first.'); await on(s, p); console.log('On, from the next time the model loads.'); }
    else if (what === 'off') { await off(s, model); console.log('Off, from the next time the model loads.'); }
    else if (what === 'status') console.log(JSON.stringify(await ask(s, ['presets', 'status', model]), null, 2));
    else if (what === 'run') {
      const r = await tune(s, model, { ...o, say: (t) => console.log(t), signal: quit.signal, stop: async () => { const why = await busy(conf); if (why) throw new Error(why); } });
      fs.mkdirSync(path.join(local, 'tuned'), { recursive: true }); fs.writeFileSync(path.join(local, 'tuned', name + '.json'), JSON.stringify({ at: new Date().toISOString(), ...r }, null, 2));
      console.log(r.better ? `Found faster settings: ${r.was} tokens a second before, ${r.now} now (${Math.round(r.faster)}% faster).${r.same ? '' : ' Answers can differ slightly.'} They're not on yet.` : `Nothing was clearly faster. ${r.message || ''}`);
      if (r.better && process.stdin.isTTY) { const rl = createInterface({ input: process.stdin, output: process.stdout }); if (/^\s*y(es)?\s*$/i.test(await rl.question('Use them? Type yes, or press Enter to keep what you have: '))) { await on(s, r.preset); console.log('On, from the next time the model loads.'); } rl.close(); }
    } else throw new Error('Use: node tools/tune.mjs plan|run|on|off|status [model]');
  } catch (e) { console.log(e.message); process.exitCode = 1; }
}
