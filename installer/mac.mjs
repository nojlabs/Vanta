// The Mac installer: looks at the Mac, picks a model that fits, shows the plan, and only after a yes downloads and sets things up.
// Safe to run again: finished downloads are kept, and chats and settings in "local" are never replaced. Which engine it sets up is one line below.
//   node installer/mac.mjs --to ~/Vanta [--dry]       Its window is installer/mac/window.mjs.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { createInterface } from 'node:readline/promises'; import { pathToFileURL } from 'node:url';
import { run, size, download, unpack, taken, freePort, put, load, modelsFile, speedTest, forWindow } from './setup.mjs';
import ENGINE from './engines/strata.mjs';

const ROOT = path.resolve(import.meta.dirname, '..'), base = (f) => new URL(f.url).pathname.split('/').pop();
export const PARTS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'mac-parts.json'), 'utf8'));

// ---------------------------------------------------------------- what this Mac has
export function look(to) {
  const ask = (cmd, ...a) => (run(cmd, a).stdout || '').trim(); let there = to; while (!fs.existsSync(there) && path.dirname(there) !== there) there = path.dirname(there);
  let disk = 0; try { const s = fs.statfsSync(there); disk = s.bavail * s.bsize; } catch {}
  return { chip: ask('sysctl', '-n', 'machdep.cpu.brand_string'), apple: ask('sysctl', '-n', 'hw.optional.arm64') === '1', memory: Math.round(Number(ask('sysctl', '-n', 'hw.memsize')) / 2 ** 30), macos: ask('sw_vers', '-productVersion'), disk };
}
/** The model that suits this Mac, or a plain reason why it can't run here. */
export function pick(mac, engine = ENGINE) {
  if (!mac.apple) throw new Error('Vanta needs a Mac with an Apple chip (M1 or newer). This one has an Intel chip.');
  if (!(parseInt(mac.macos) >= 15)) throw new Error(`Vanta needs macOS 15 or newer, and this Mac has ${mac.macos || 'an unknown version'}. Update it under System Settings, General, Software Update, and start this again.`);
  if (mac.memory < engine.minimum) throw new Error(`This Mac has ${mac.memory} GB of memory. ${engine.name} needs at least ${engine.minimum} GB for Vanta’s chat model, so the installer stops here. This Mac can still open a Vanta that runs on another computer.`);
  const all = engine.models.filter((m) => mac.memory >= m.memory), model = all.find((m) => m.best) || all[0];
  return { model, fits: [model, ...all.filter((m) => m !== model)], context: engine.context(mac.memory), note: engine.note?.(mac.memory) || '' };
}
/** Folders that iCloud may move away while the model is being read. */
export function folderFault(to, home = os.homedir()) {
  if (!path.isAbsolute(to) || to === '/' || to === home) return 'Pick a folder of its own, like ~/Vanta.';
  if (/["%!^&$`\\]/.test(to)) return 'Pick a folder name without " % ! ^ & $ ` or \\.';
  if (['Desktop', 'Documents', 'Library'].some((n) => (to.toLowerCase() + '/').startsWith(path.join(home, n).toLowerCase() + '/'))) return 'Pick a folder outside Desktop, Documents and Library, like ~/Vanta. iCloud can move files away from there while they’re in use.';
  return '';
}
export function planText({ mac, model, note }, to, { parts = PARTS, engine = ENGINE } = {}) {
  const files = [...engine.files, parts.swap], small = files.reduce((a, f) => a + f.size, 0), get = small + model.size, need = get + small * 3 + model.room;
  return { get, need, text: [`This Mac: ${mac.chip} with ${mac.memory} GB of memory, macOS ${mac.macos}, ${size(mac.disk)} free where Vanta goes.`, ...(parseInt(mac.macos) < 26 ? ['On this macOS, Vanta reads long messages about 10 times slower than on macOS 26 or newer. If you can update macOS first, do.'] : []), ...(note ? [note] : []), '', `The plan, in ${to}:`, '  1. Copy Vanta there.',
    ...files.map((f, i) => `  ${i + 2}. Get ${f.what}: ${size(f.size)} from github.com (${f.license}).`),
    `  ${files.length + 2}. Get the chat model ${model.name}: ${size(model.size)} from huggingface.co (${model.license}).${model.uncensored ? ' This model is uncensored: it refuses much less, so judge its answers yourself.' : ''}`, `  ${files.length + 3}. Put Vanta on your desktop.`, `  ${files.length + 4}. Speed test: find the fastest settings for this Mac. It asks you first.`, '', `Downloads: ${size(get)}. It needs about ${size(need)} of free space while it sets up. Each file is checked before it's used.`, 'Nothing is opened to the internet, and it needs no password.'].join('\n') };
}

// ---------------------------------------------------------------- the work
/** Written new instead of copied: a copy would keep macOS's "downloaded" mark, and it would ask about every file again. */
function copyApp(to) {
  if (fs.existsSync(to) && fs.realpathSync(to) === fs.realpathSync(ROOT)) return;
  const copy = (from, dest) => { if (fs.statSync(from).isDirectory()) { fs.mkdirSync(dest, { recursive: true }); for (const n of fs.readdirSync(from)) copy(path.join(from, n), path.join(dest, n)); } else { fs.writeFileSync(dest, fs.readFileSync(from)); if (dest.endsWith('.sh')) fs.chmodSync(dest, 0o755); } };
  for (const n of ['app', 'engine', 'tools', 'installer', 'docs']) { fs.rmSync(path.join(to, n), { recursive: true, force: true }); if (fs.existsSync(path.join(ROOT, n))) copy(path.join(ROOT, n), path.join(to, n)); }
  for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) if (e.isFile() && !e.name.startsWith('.') && !e.name.endsWith('.bat')) copy(path.join(ROOT, e.name), path.join(to, e.name));
  fs.rmSync(path.join(to, 'local', 'update'), { recursive: true, force: true }); // the version kept from before no longer fits these files
}
/** For the shell: any folder name, as one word. */
const sh = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
/** Small files to double-click. They're made here, not downloaded, so macOS doesn't block them, and updates never need to touch them. */
const STARTERS = { 'Start Vanta': 'start', 'Connect my devices': 'connect', 'Find fastest settings': 'tune' }, starter = (to, n) => `#!/bin/bash\nexec /bin/bash ${sh(path.join(to, 'installer', 'mac', n + '.sh'))} "$@"\n`;
/** A file on the desktop that opens Vanta. One that belongs to another copy, or to the person, is never replaced. */
function onDesktop(to, desktop) {
  const text = starter(to, 'start'); for (let i = 1; i < 50; i++) { const f = path.join(desktop, `Vanta${i > 1 ? ' ' + i : ''}.command`); if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') !== text) continue; fs.writeFileSync(f, text, { mode: 0o755 }); return path.basename(f); } return '';
}
/** The list of models for llama-swap. JSON text is also valid YAML, so odd folder names can't break it. */
export const engineFile = ({ command, env, model }) => `# Written by the installer. Which chat models there are, and how they start.\nhealthCheckTimeout: 900\nmodels:\n  ${JSON.stringify(model.id)}:\n    name: ${JSON.stringify(model.name)}\n    cmd: ${JSON.stringify(command.map((a) => /^[\w.\-:/${}]+$/.test(a) ? a : `"${a}"`).join(' '))}\n    ttl: 900\n    env: ${JSON.stringify(Object.entries(env).map(([k, v]) => `${k}=${v}`))}\n`;

export async function install({ to, mac = look(to), parts = PARTS, engine = ENGINE, choose, ask = async () => false, say = console.log, bar = () => {}, show = true, desktop = path.join(os.homedir(), 'Desktop'), ports = [4350, 8350], tuner, signal, node = process.env.VANTA_NEW_NODE || (/\/parts\/nodejs\/bin\/node$/.test(process.execPath) ? path.dirname(path.dirname(process.execPath)) : '') }) {
  const fault = folderFault(to); if (fault) throw new Error(fault);
  const p = pick(mac, engine), model = (choose && await choose(p.fits)) || p.model, plan = planText({ mac, model, note: p.note }, to, { parts, engine }), at = (...x) => path.join(to, ...x); say('\n' + plan.text);
  const here = !!engine.ready?.(at, model), need = here ? 5e9 : plan.need; if (mac.disk < need) throw new Error(`There isn’t enough room: this needs about ${size(need)} free, and there’s ${size(mac.disk)}.`);
  const was = load(at('local', 'config.json')); if (was && await taken(was.port)) throw new Error('Vanta is open. Close its window and start this again.');
  if (!(await ask('\nStart? Type yes: '))) { say('Nothing was downloaded or changed.'); return null; }
  spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); // the Mac stays awake until this is done

  fs.mkdirSync(to, { recursive: true }); copyApp(to); say('Copied Vanta.');
  if (node && path.resolve(node) !== at('parts', 'nodejs')) { const part = at('parts', 'nodejs.part'); fs.rmSync(part, { recursive: true, force: true }); fs.cpSync(node, part, { recursive: true, verbatimSymlinks: true }); fs.rmSync(at('parts', 'nodejs'), { recursive: true, force: true }); fs.renameSync(part, at('parts', 'nodejs')); }
  for (const [n, f] of Object.entries(STARTERS)) fs.writeFileSync(at(n + '.command'), starter(to, f), { mode: 0o755 });
  const get = async (f, dir) => { const file = at('parts', 'downloads', base(f)), r = await download(f, file, { say: (a, b) => bar(base(f), a, b) }); say(`${r === 'kept' ? 'Already here' : 'Got'}: ${base(f)}`); await unpack([file], dir, f.version); return dir; };
  const unpacked = []; for (const f of engine.files) unpacked.push(await get(f, at('parts', engine.id, 'program'))); await get(parts.swap, at('parts', 'llama-swap'));
  if (!fs.existsSync(at('parts', 'llama-swap', 'llama-swap'))) throw new Error('A download is missing its main file.');
  const local = at('local'), saved = at('local', 'saved-chats'); fs.mkdirSync(local, { recursive: true }); fs.chmodSync(local, 0o700); // only this account may open the personal folder
  const set = await engine.setUp({ at, unpacked: unpacked[0], model, context: p.context, say, show, saved }); fs.mkdirSync(saved, { recursive: true });
  if (!set.sees) say('Note: Vanta works, but can’t look at pictures yet, because one download didn’t arrive. Start this again later to get it.');

  // A second run keeps the ports, the name and everything the person changed.
  const port = was?.port || await freePort(ports[0]), enginePort = (was?.engineUrl && +new URL(was.engineUrl).port) || await freePort(ports[1], [port]), url = `http://127.0.0.1:${enginePort}`;
  put(at('local', 'engine.yaml'), engineFile({ ...set, model })); put(at('local', 'models.json'), modelsFile(model, enginePort, p.context));
  put(at('local', 'config.json'), { ...load(path.join(ROOT, 'config.example.json')), address: `http://localhost:${port}`, ...was, port, ...set.conf, engineUrl: url + '/v1', swaps: [url, ...(was?.swaps || []).filter((u) => u !== url)] });
  const settings = load(at('local', 'settings.json')); if (settings?.model && settings.model !== model.id) put(at('local', 'settings.json'), { ...settings, model: model.id });
  put(at('local', 'engine-port.txt'), String(enginePort)); say('Wrote the settings.');
  let icon = ''; try { icon = onDesktop(to, desktop); } catch {} say(icon ? `Put “${icon}” on your desktop.` : `Couldn’t put Vanta on your desktop. Open it with “Start Vanta.command” in ${to}.`);
  fs.rmSync(at('parts', 'downloads'), { recursive: true, force: true });
  // Last, so everything already works if the person skips it or closes the window.
  const tuned = set.conf.strata ? await speedTest({ strata: set.conf.strata, model, say, ask, tuner, signal }) : null;
  say('\nVanta is ready. Open it from your desktop, and type the 8 numbers its window shows.\nFor your phone, iPad or another Mac: “Connect my devices.command” in Vanta’s folder.');
  return { port, enginePort, model, icon, tuned, pictures: set.sees };
}

const args = process.argv.slice(2);
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href && args.includes('--talk')) await forWindow({ to: args[args.indexOf('--to') + 1], folder: args[args.indexOf('--talk') + 1], id: args[args.indexOf('--model') + 1], work: install });
else if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const a = args, to = path.resolve(a[a.indexOf('--to') + 1] || ''), dry = a.includes('--dry'), rl = createInterface({ input: process.stdin, output: process.stdout }); let last = 0;
  try {
    if (!a.includes('--to')) throw new Error('Use: node installer/mac.mjs --to ~/Vanta [--dry]');
    if (dry) { const fault = folderFault(to); if (fault) throw new Error(fault); const mac = look(to), plan = planText({ mac, ...pick(mac) }, to); console.log(`\n${plan.text}\n\n${mac.disk < plan.need ? `There isn’t enough room for this. It needs about ${size(plan.need)} free.\n` : ''}Practice run: nothing was downloaded or changed.`); }
    else await install({ to, ask: async (q) => /^\s*y(es)?\s*$/i.test(await rl.question(q)),
      choose: async (fits) => { if (fits.length < 2) return null; console.log('\nChat models that fit this Mac:'); fits.forEach((m, i) => console.log(`  ${i + 1}. ${m.name}, ${size(m.size)}: ${m.about}${i ? '' : ' (best for this Mac)'}`)); return fits[+(await rl.question('Which one? Press Enter for 1: ')).trim() - 1] || null; },
      bar: (n, x, y) => { if (process.stdout.isTTY && (Date.now() - last > 500 || x === y)) { last = Date.now(); process.stdout.write(`\r  ${n.slice(0, 44)}  ${(100 * x / y).toFixed(0)}% of ${size(y)}   ${x === y ? '\n' : ''}`); } } });
  } catch (e) { console.log(`\nIt stopped: ${e.message}`); process.exitCode = 1; } finally { rl.close(); }
}
