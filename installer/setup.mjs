// The installer: looks at the PC, picks a model that fits, shows the plan, and only after a yes downloads and sets things up.
// Safe to run again: finished downloads are kept, and chats and settings in "local" are never replaced.
//   node installer/setup.mjs --to D:\Vanta [--dry] [--yes]
import fs from 'node:fs'; import fsp from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process'; import { createHash, randomUUID } from 'node:crypto'; import { createInterface } from 'node:readline/promises'; import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..'), GB = 1e9, nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const PARTS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'parts.json'), 'utf8'));
const run = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 120000, ...o });
const size = (n) => n >= GB ? `${(n / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`, sum = (l) => l.reduce((a, f) => a + f.size, 0), base = (f) => decodeURIComponent(new URL(f.url).pathname.split('/').pop());

// ---------------------------------------------------------------- what this PC has
export function look(to) {
  const r = run('nvidia-smi', ['--query-gpu=name,memory.total,memory.free,driver_version,compute_cap', '--format=csv,noheader,nounits']);
  const cards = r.status === 0 ? r.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => { const [name, total, free, driver, cap] = l.split(',').map((x) => x.trim()); return { name, total: +total, free: +free, driver: parseFloat(driver), cap: parseFloat(cap) }; }) : [];
  let there = to; while (!fs.existsSync(there) && path.dirname(there) !== there) there = path.dirname(there);
  let disk = 0; try { const s = fs.statfsSync(there); disk = s.bavail * s.bsize; } catch {}
  return { cards, ram: Math.round(os.totalmem() / 1048576), disk };
}
/** The model that suits this PC, or a plain reason why Strata can't run here. There's no other engine to fall back to. */
export function pick(pc, parts = PARTS) {
  const s = parts.strata, gb = (n) => (n / 1024).toFixed(0), can = pc.cards.filter((c) => c.cap >= s.cap).sort((a, b) => b.total - a.total), card = can[0], no = (why) => new Error(`${why} Vanta needs Strata, so the installer stops here.`);
  if (!pc.cards.length) throw no('No NVIDIA graphics card was found. Strata needs an RTX card, 20 series or newer, with its driver from nvidia.com/drivers.');
  if (!card) throw no(`Your ${pc.cards[0].name} is too old. Strata needs an RTX card, 20 series or newer.`);
  if (card.total < s.card) throw no(`Your ${card.name} has ${gb(card.total)} GB. Strata needs a graphics card with at least 6 GB.`);
  if (pc.ram < s.ram) throw no(`This PC has ${gb(pc.ram)} GB of memory. It needs at least 16 GB.`);
  if (card.driver < s.driver) throw new Error(`The driver of your ${card.name} is too old for Strata (${card.driver}, it needs ${s.driver}). Get the newest one from nvidia.com/drivers and start this again.`);
  const all = parts.models.filter((m) => card.total >= m.card && pc.ram >= m.ram), model = all.find((m) => card.total >= m.best);
  return { card, model, fits: [model, ...all.filter((m) => m !== model)], context: card.total >= 15000 ? 131072 : card.total >= 11000 ? 65536 : 32768, slow: card.total < 11500 || pc.ram < 30000 };
}

// ---------------------------------------------------------------- downloads
/** Gets one file, goes on where it stopped, and refuses anything that isn't exactly the expected file. */
export async function download(f, to, { say = () => {}, tries = 6, pause = 3000 } = {}) {
  const done = to + '.ok', part = to + '.part'; if (fs.existsSync(to) && fs.existsSync(done) && fs.statSync(to).size === f.size && fs.readFileSync(done, 'utf8') === f.sha256) return 'kept';
  await fsp.mkdir(path.dirname(to), { recursive: true }); let why = '';
  for (let i = 0; i < tries; i++) {
    if (i) await nap(pause * i);
    let have = fs.existsSync(part) ? fs.statSync(part).size : 0; if (have > f.size) { await fsp.rm(part); have = 0; }
    try {
      if (have < f.size) {
        const quiet = new AbortController(); let watch = setTimeout(() => quiet.abort(), 60000); const alive = () => { clearTimeout(watch); watch = setTimeout(() => quiet.abort(), 60000); };
        try {
          const r = await fetch(f.url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: quiet.signal }); if (!r.ok) throw new Error(`the site answered with error ${r.status}`); if (have && r.status !== 206) have = 0;
          const out = await fsp.open(part, have ? 'a' : 'w'); try { for await (const d of r.body) { alive(); have += d.length; if (have > f.size) throw new Error('the file is bigger than it should be'); await out.write(d); say(have, f.size); } } finally { await out.close(); }
        } finally { clearTimeout(watch); }
        if (have < f.size) throw new Error('the connection stopped early');
      }
      const h = createHash('sha256'); for await (const d of fs.createReadStream(part, { highWaterMark: 1 << 22 })) h.update(d);
      if (h.digest('hex') !== f.sha256) { await fsp.rm(part); throw new Error('the file isn’t the one it should be'); }
      await fsp.rename(part, to); await fsp.writeFile(done, f.sha256); return 'new';
    } catch (e) { if (e.code === 'ENOSPC') throw new Error('The disk is full. Make room and start this again, it goes on where it stopped.'); why = e.cause?.code || e.message; }
  }
  throw new Error(`Couldn’t download ${path.basename(to)}: ${why}. Start this again later, it goes on where it stopped.`);
}
/** The folder Strata's program is in. */
const program = (dir) => [dir, ...fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name))].find((d) => fs.existsSync(path.join(d, 'strata.py')));
/** Unpacks zips next to each other, once per version. */
export async function unpack(zips, dir, version) {
  const mark = path.join(dir, 'version.txt'); if (fs.existsSync(mark) && fs.readFileSync(mark, 'utf8') === version) return;
  const fresh = `${dir}.${randomUUID().slice(0, 8)}`; await fsp.mkdir(fresh, { recursive: true });
  try {
    for (const z of zips) { const r = run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', z, '-C', fresh], { timeout: 600000 }); if (r.status !== 0) throw new Error(`Couldn’t unpack ${path.basename(z)}: ${(r.stderr || r.error?.message || '').trim()}`); }
    await fsp.writeFile(path.join(fresh, 'version.txt'), version); await fsp.rm(dir, { recursive: true, force: true }); await fsp.rename(fresh, dir);
  } catch (e) { await fsp.rm(fresh, { recursive: true, force: true }); if (['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw new Error('Vanta is still open. Close its window and start this again.'); throw e; }
}

// ---------------------------------------------------------------- the settings it writes
/** Whether something listens there. */
const taken = (port) => new Promise((ok) => { const s = net.connect({ port, host: '127.0.0.1' }); s.on('connect', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); s.setTimeout(1000, () => { s.destroy(); ok(false); }); });
async function freePort(from, not = []) { for (let p = from; p < from + 100; p++) if (!not.includes(p) && !(await taken(p))) return p; throw new Error('No free port was found.'); }
const quote = (a) => /^[\w.\-:/\\$\{\}]+$/.test(a) ? a : `"${a}"`;
/** Keeps everything Strata writes inside Vanta's folder. Once it's set up, `shut` also keeps it off the internet: every web request goes to a closed door. */
export function strataEnv(home, shut) {
  const at = (...x) => path.join(home, ...x), no = 'http://127.0.0.1:9';
  return { STRATA_DATA_DIR: at('local', 'Strata'), LOCALAPPDATA: at('local'), APPDATA: at('roaming'), STRATA_HOME: at('home'), TEMP: at('tmp'), TMP: at('tmp'), STRATA_UPDATE_CHECK: '0', STRATA_NO_PATH: '1', PYTHONUTF8: '1', PYTHONNOUSERSITE: '1', PYTHONHOME: '', PYTHONPATH: '',
    ...(shut ? { HTTPS_PROXY: no, HTTP_PROXY: no, ALL_PROXY: no, NO_PROXY: '127.0.0.1,localhost', HF_ENDPOINT: no } : {}) };
}
/** The list of models for llama-swap. JSON text is also valid YAML, so odd folder names can't break it. */
export function engineFile({ strata, saved, model }) {
  const cmd = [strata.python, path.join(strata.folder, 'serve', 'server.py'), '--engine', 'strata', '--config', strata.models[model.id], '--host', '127.0.0.1', '--port', '${PORT}', '--any-model', '--offline', '--no-api-key', '--slot-save-path', saved].map(quote).join(' ');
  return `# Written by the installer. Which chat models there are, and how they start.\nhealthCheckTimeout: 900\nmodels:\n  ${JSON.stringify(model.id)}:\n    name: ${JSON.stringify(model.name)}\n    cmd: ${JSON.stringify(cmd)}\n    ttl: 900\n    env: ${JSON.stringify(Object.entries(strata.env).map(([k, v]) => `${k}=${v}`))}\n`;
}
export function modelsFile(model, port, context) {
  return { providers: { vanta: { baseUrl: `http://127.0.0.1:${port}/v1`, models: [{ id: model.id, name: model.name, contextWindow: context, maxTokens: 8192, reasoning: true, input: ['text', 'image'],
    thinkingLevelMap: { off: 'off', minimal: 'low', low: 'low', medium: 'high', high: 'high', xhigh: 'xhigh' }, inputLimits: { images: { resize: { maxWidth: 768, maxHeight: 768, maxBytes: 262144, jpegQuality: 80 } } } }] } } };
}
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.part', typeof t === 'string' ? t : JSON.stringify(t, null, 2) + '\n'); fs.renameSync(f + '.part', f); };
const load = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`${f} has a mistake in it: ${e.message}`); } };

/** The app's own files. "local", "parts" and "models" are never touched here. */
function copyApp(to) {
  if (path.resolve(to).toLowerCase() === ROOT.toLowerCase()) return;
  for (const n of ['app', 'engine', 'tools', 'installer', 'docs']) { if (!fs.existsSync(path.join(ROOT, n))) continue; fs.rmSync(path.join(to, n), { recursive: true, force: true }); fs.cpSync(path.join(ROOT, n), path.join(to, n), { recursive: true }); }
  for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) if (e.isFile() && !e.name.startsWith('.')) fs.copyFileSync(path.join(ROOT, e.name), path.join(to, e.name));
}
/** Only this Windows account, the system and administrators may open the personal folder. */
function lockDown(dir) { const who = run('whoami', ['/user', '/fo', 'csv', '/nh']).stdout?.match(/S-1-[\d-]+/)?.[0]; if (who) return run('icacls', [dir, '/inheritance:r', '/grant:r', `*${who}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', '/q']).status === 0; }
/** Named after the folder when that says Vanta, like VantaTest. A shortcut to another copy is never replaced. Returns its name. */
function shortcut(to, desktop) {
  const name = /vanta/i.test(path.basename(to)) ? path.basename(to) : 'Vanta', s = `$w=New-Object -ComObject WScript.Shell;$d=$env:V_DESK;if(-not $d){$d=[Environment]::GetFolderPath('Desktop')};$t=(Join-Path $env:V_TO 'Start Vanta.bat');$n=$env:V_NAME;$i=1;while((Test-Path -LiteralPath (Join-Path $d ($n+'.lnk'))) -and $w.CreateShortcut((Join-Path $d ($n+'.lnk'))).TargetPath -ne $t){$i++;$n=$env:V_NAME+' '+$i};$l=$w.CreateShortcut((Join-Path $d ($n+'.lnk')));$l.TargetPath=$t;$l.WorkingDirectory=$env:V_TO;$l.WindowStyle=7;$l.Save();[Console]::OutputEncoding=[Text.Encoding]::UTF8;$n`;
  const r = run('powershell.exe', ['-NoProfile', '-Command', s], { env: { ...process.env, V_TO: to, V_NAME: name, V_DESK: desktop || '' } }); return r.status === 0 ? r.stdout.trim() : '';
}

// ---------------------------------------------------------------- the plan, then the work
export function planText({ pc, card, model, slow }, to, parts = PARTS) {
  const s = parts.strata, zips = [...parts.swap.files, ...s.files], get = sum(zips) + s.engine + model.size, need = get + sum(zips) * 3 + s.engine * 2 + 11 * GB;
  return { need, get, text: [
    `This PC: ${card.name} with ${Math.round(card.total / 1024)} GB, ${Math.round(pc.ram / 1024)} GB of memory, ${size(pc.disk)} free where Vanta goes.`, ...(slow ? ['It will run, but slowly: Strata suggests a graphics card with 12 GB, and 32 GB of memory helps.'] : []), '', `The plan, in ${to}:`,
    `  1. Copy Vanta there.`, `  2. Get ${s.what}: ${size(sum(s.files) + s.engine)} from github.com (${s.license}).`, `  3. Get ${parts.swap.what}: ${size(sum(parts.swap.files))} from github.com (${parts.swap.license}).`,
    `  4. Get the chat model ${model.name}: ${size(model.size)} from huggingface.co (${model.license}).`, `  5. Put a Vanta shortcut on your desktop.`, `  6. Speed test: find the fastest settings for this PC. It asks you first.`, '',
    `Downloads: ${size(get)}. Each file is checked before it's used.`, `Nothing is opened to the internet, and it needs no administrator rights.`].join('\n') };
}
// ---------------------------------------------------------------- the speed test
/** Explains the test, runs it after a yes, shows what it found, and uses that only after another yes. Returns what it now uses, or null. */
export async function speedTest({ strata, model, say, ask, tuner, stop, signal }) {
  const config = strata.models[model.id], T = tuner || await import(pathToFileURL(path.join(ROOT, 'tools', 'tune.mjs')).href), how = { exact: true };
  let p; try { p = await T.plan(strata, config, how); } catch (e) { say(`\nThe speed test can’t run now: ${e.message}\nVanta works without it. Try later with "Find fastest settings.bat" in Vanta’s folder.`); return null; }
  if (!p.tries.length) { say('\nSpeed test: Strata knows no other settings worth trying on this PC, so there’s nothing to do.'); return null; }
  say(`\nSpeed test: make Vanta as fast as this PC allows\n  What it does: Strata starts the chat model several times, each time with different settings, and measures how fast it answers. It only tries settings that can’t change the answers.\n  How long: about ${Math.max(1, Math.round(p.minutes))} minutes.\n  Meanwhile: close games and other heavy programs. The PC may feel slow.\n  It downloads nothing, and asks you before it changes any setting. To stop early, press Ctrl+C.`);
  if (!(await ask('Run it now? Type yes, or press Enter to skip: '))) { say('Skipped. You can run it any time with "Find fastest settings.bat" in Vanta’s folder.'); return null; }
  for (const c of tuner ? [] : look(ROOT).cards) if (c.total - c.free > 2500) say(`  Note: other programs are using ${((c.total - c.free) / 1024).toFixed(1)} GB of your ${c.name}, so the result may be off. Another copy of Vanta counts too.`);
  const t0 = Date.now(), sign = setInterval(() => say(`  Still measuring, ${Math.round((Date.now() - t0) / 60000)} min so far.`), 60000); // Strata is quiet meanwhile
  let r; try { r = await T.tune(strata, config, { ...how, say: (t) => say('  ' + t), stop, signal }); } catch (e) { say(`The test didn’t finish, so your settings stay as they are: ${e.message}`); return null; } finally { clearInterval(sign); }
  if (!r.better && r.outcome === 'inconclusive') { say('\nResult: no clear winner. The speeds jumped around too much, probably because other programs were using the PC. Your settings stay as they are. Close games and other heavy programs, then try again with "Find fastest settings.bat" in Vanta’s folder.'); return null; }
  if (!r.better) { say('\nResult: your settings are already the fastest it found. Nothing to change.'); return null; }
  say(`\nResult: faster settings found. It wrote ${Math.round(r.was)} words or word pieces a second before, and ${Math.round(r.now)} now (${Math.round(r.faster)}% faster).`);
  if (!(await ask('Use these settings? You can go back any time. Type yes or no: '))) { say('OK, your settings stay as they are.'); return null; }
  try { await T.on(strata, r.preset); } catch (e) { say(`Couldn’t turn them on, so your settings stay as they are: ${e.message}`); return null; }
  say('Done, Vanta now uses them. To go back, open "Find fastest settings.bat" in Vanta’s folder.'); return r;
}

/** Runs one of Strata's own commands in this window, so its progress shows. */
const strataRun = (strata, args, show) => new Promise((ok) => { const p = spawn(strata.python, [path.join(strata.folder, 'strata.py'), ...args], { cwd: strata.folder, env: { ...process.env, ...strata.env }, stdio: ['ignore', show ? 'inherit' : 'pipe', show ? 'inherit' : 'pipe'], windowsHide: !show }); let o = ''; for (const s of [p.stdout, p.stderr]) s?.on('data', (d) => { o = (o + d).slice(-4000); }); p.on('error', (e) => ok({ code: -1, out: e.message })); p.on('close', (code) => ok({ code, out: o.trim() })); });

/** Everything after the plan. The tests hand in their own parts, Strata and tuner. */
export async function install({ to, pc = look(to), parts = PARTS, choose, say = console.log, ask = async () => false, bar = () => {}, tuner, signal, python, show = true, desktop, ports = [4350, 8350], restrict = true }) {
  const p = { pc, ...pick(pc, parts) }; if (choose) p.model = (await choose(p.fits)) || p.model; const { model, context } = p, plan = planText(p, to, parts); say('\n' + plan.text);
  const at = (...x) => path.join(to, ...x), zfile = (f) => at('parts', 'downloads', base(f)), home = at('parts', 'strata'), config = path.join(home, 'local', 'Strata', 'install', `strata-qwen4-35b-a3b-${model.build.toLowerCase()}.json`), here = fs.existsSync(config);
  if (pc.disk < (here ? 5 * GB : plan.need)) throw new Error(`There isn’t enough room: this needs about ${size(here ? 5 * GB : plan.need)} free, and ${to} has ${size(pc.disk)}.`);
  if (/["%!^&]/.test(to)) throw new Error('Pick a folder name without " % ! ^ or &.');
  if (!(await ask('\nStart? Type yes: '))) { say('Nothing was downloaded or changed.'); return null; }
  const was = load(at('local', 'config.json')); if (was && await taken(was.port)) throw new Error('Vanta is open. Close its window and start this again.');

  fs.mkdirSync(to, { recursive: true }); copyApp(to); say('Copied Vanta.');
  const get = async (f, file) => { const r = await download(f, file, { say: (a, b) => bar(base(f), a, b) }); say(`${r === 'kept' ? 'Already here' : 'Got'}: ${base(f)}`); return file; };
  const zips = []; for (const f of parts.strata.files) zips.push(await get(f, zfile(f))); const swapZips = []; for (const f of parts.swap.files) swapZips.push(await get(f, zfile(f)));
  await unpack(zips, path.join(home, 'terminal'), parts.strata.version); await unpack(swapZips, at('parts', 'llama-swap'), parts.swap.version);
  const folder = program(path.join(home, 'terminal')); if (!folder || !fs.existsSync(at('parts', 'llama-swap', 'llama-swap.exe'))) throw new Error('A download is missing its main file.');
  for (const n of ['local', 'roaming', 'home', 'tmp']) fs.mkdirSync(path.join(home, n), { recursive: true });
  const strata = { python: python || path.join(folder, 'python', 'python.exe'), folder, env: strataEnv(home), models: { [model.id]: config } };
  // Strata looks at the PC itself (also the processor) before the big downloads.
  const check = await strataRun(strata, ['install', '--check']); if (check.code) throw new Error(check.code === 3221225781 ? 'Strata needs Microsoft’s Visual C++ files. Get them from https://aka.ms/vs/17/release/vc_redist.x64.exe and start this again.' : `Strata says it can’t run on this PC, so Vanta can’t either:\n${check.out.split(/\r?\n/).slice(-12).join('\n')}`);
  say('Strata checked this PC: it can run here.\n\nNow Strata gets its engine and the chat model. This is the big part. If it stops, start this again and it goes on where it was.\n');
  // The part that guesses words ahead is always asked for: left to itself, Strata leaves it out when another program happens to fill the card right now.
  const set = await strataRun(strata, ['install', '--family', 'qwen4-35b-a3b', '--model', model.build, '--ple', 'q4', '--mtp', 'on', '--kv', 'int8', '--vision', 'cpu', '--context', String(context), '--port', '8080', '--data-dir', at('models'), '--source', 'huggingface', '--feed', parts.strata.feed, '--no-start', '--yes'], show);
  if (set.code || !fs.existsSync(config)) throw new Error('Strata couldn’t finish setting up the chat model. The reason is just above. Start this again, everything it already got is kept.');
  strata.env = strataEnv(home, true);

  // ---- the settings. A second run keeps the ports, the name and everything the person changed.
  const local = at('local'); fs.mkdirSync(local, { recursive: true }); if (restrict && !lockDown(local)) say('Note: other Windows accounts on this PC may be able to open Vanta’s folder.');
  const oldEngine = was?.engineUrl ? +new URL(was.engineUrl).port : 0, port = was?.port || await freePort(ports[0]), enginePort = oldEngine || await freePort(ports[1], [port]), saved = at('local', 'saved-chats'); fs.mkdirSync(saved, { recursive: true });
  put(path.join(local, 'engine.yaml'), engineFile({ strata, saved, model })); put(path.join(local, 'models.json'), modelsFile(model, enginePort, context));
  put(path.join(local, 'config.json'), { ...JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8')), address: `http://localhost:${port}`, ...was, port, strata, engineUrl: `http://127.0.0.1:${enginePort}/v1`, swaps: [`http://127.0.0.1:${enginePort}`, ...(was?.swaps || []).filter((u) => u !== `http://127.0.0.1:${enginePort}`)] });
  const settings = load(path.join(local, 'settings.json')); if (settings?.model && settings.model !== model.id) put(path.join(local, 'settings.json'), { ...settings, model: model.id });
  put(path.join(local, 'engine-port.txt'), String(enginePort)); say('Wrote the settings.');

  const icon = desktop === false ? '' : shortcut(to, desktop); if (desktop !== false) say(icon ? `Put “${icon}” on your desktop.` : `Couldn’t make a shortcut. Open Vanta with "Start Vanta.bat" in ${to}.`);
  await fsp.rm(at('parts', 'downloads'), { recursive: true, force: true });
  // Last, so everything already works if the person skips it or closes the window.
  const tuned = await speedTest({ strata, model, say, ask, tuner, signal });
  say(`\nVanta is ready. Open it with the shortcut, and type the 8 numbers its window shows.\nFor your Mac, phone or iPad: "Connect my devices.bat" in ${to}, and docs\\SETUP.md.`);
  return { port, enginePort, model, tuned, strata };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const a = process.argv.slice(2), to = path.resolve(a[a.indexOf('--to') + 1] || ''), dry = a.includes('--dry'), yes = a.includes('--yes');
  try {
    if (!a.includes('--to')) throw new Error('Use: node installer/setup.mjs --to D:\\Vanta [--dry] [--yes]');
    if (dry) { const pc = look(to), p = pick(pc), plan = planText({ pc, ...p }, to); console.log(`\n${plan.text}\n\n${pc.disk < plan.need ? `There isn’t enough room for this. It needs about ${size(plan.need)} free.\n` : ''}Practice run: nothing was downloaded or changed.`); }
    else {
      const rl = yes ? null : createInterface({ input: process.stdin, output: process.stdout }), tty = process.stdout.isTTY, quit = new AbortController(); let last = 0, testing = false;
      const end = () => { if (testing) quit.abort(new Error('You stopped it.')); else process.exit(130); }; rl?.on('SIGINT', end); process.on('SIGINT', end);
      const ask = async (q) => { testing = false; const a = yes || /^\s*y(es)?\s*$/i.test(await rl.question(q)); testing = a && /^Run it now/.test(q); return a; };
      const choose = async (fits) => { if (yes || fits.length < 2) return null; console.log('\nChat models that fit this PC:'); fits.forEach((m, i) => console.log(`  ${i + 1}. ${m.name}, ${size(m.size)}: ${m.about}${i ? '' : ' (best for this PC)'}`)); return fits[+(await rl.question('Which one? Press Enter for 1: ')).trim() - 1] || null; };
      const bar = (n, x, y) => { if (tty && (Date.now() - last > 500 || x === y)) { last = Date.now(); process.stdout.write(`\r  ${n.slice(0, 44)}  ${(100 * x / y).toFixed(0)}% of ${size(y)}   ${x === y ? '\n' : ''}`); } };
      try { await install({ to, ask, choose, bar, signal: quit.signal }); } finally { rl?.close(); }
    }
  } catch (e) { console.log(`\nIt stopped: ${e.message}`); process.exitCode = 1; }
}
