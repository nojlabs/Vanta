// Lets your own Mac, phone and iPad open Vanta through Tailscale. Only devices in your own Tailscale network can reach it,
// and each one still has to be approved in Vanta. It never uses Funnel, which would open it to the internet.
//   node tools/connect.mjs        set it up      node tools/connect.mjs --off   undo it
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { createInterface } from 'node:readline/promises'; import { pathToFileURL } from 'node:url'; import { BOX, MAC } from '../engine/host.mjs';
const EXE = ['C:\\Program Files\\Tailscale\\tailscale.exe', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', 'tailscale'];
const real = (...a) => { for (const e of EXE) { const r = spawnSync(e, a, { encoding: 'utf8', windowsHide: true, timeout: 45000 }); if (r.error?.code === 'ENOENT') continue; return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || ''), json: () => JSON.parse(r.stdout || '{}') }; } return null; };

export async function connect({ local, off = false, ts = real, ask, say = console.log }) {
  const file = path.join(local, 'config.json'), conf = JSON.parse(fs.readFileSync(file, 'utf8')), save = (c) => { fs.writeFileSync(file + '.part', JSON.stringify(c, null, 2) + '\n'); fs.renameSync(file + '.part', file); };
  const here = `http://127.0.0.1:${conf.port}`, s = ts('status', '--json');
  if (!s) throw new Error(`Tailscale isn’t on this ${BOX} yet. Get it from https://tailscale.com/download, sign in, and start this again.`);
  let me = {}; try { me = s.json(); } catch {} if (me.BackendState !== 'Running') throw new Error('Tailscale isn’t connected. Open it, sign in, and start this again.');
  const name = String(me.Self?.DNSName || '').replace(/\.$/, ''); if (!name) throw new Error(`Tailscale didn’t give this ${BOX} a name. Turn on MagicDNS at https://login.tailscale.com/admin/dns and start this again.`);
  let web = {}; try { web = ts('serve', 'status', '--json').json().Web || {}; } catch {}
  const goes = (port) => Object.values(web[`${name}:${port}`]?.Handlers || {}).map((h) => h.Proxy || 'other'), ours = [443, 8443, 10443].find((p) => goes(p).includes(here));
  if (off) {
    if (ours) { if (!(await ask('Turn off Vanta’s address for your other devices? Type yes: '))) return say('Nothing was changed.'); const r = ts('serve', `--https=${ours}`, 'off'); if (!r.ok) throw new Error('Tailscale said: ' + r.out.trim()); }
    save({ ...conf, address: `http://localhost:${conf.port}` }); return say('Off. Close Vanta’s window and open it again.');
  }
  const port = ours || [443, 8443, 10443].find((p) => !goes(p).length); if (!port) throw new Error('Tailscale already uses all the addresses this can pick from.');
  const address = `https://${name}${port === 443 ? '' : ':' + port}`;
  if (!ours) {
    say(`Your devices will open Vanta at ${address}\nOnly devices in your own Tailscale network can reach it. It isn’t opened to the internet.`);
    if (!(await ask('Turn it on? Type yes: '))) return say('Nothing was changed.');
    const r = ts('serve', '--bg', `--https=${port}`, here); if (!r?.ok) throw new Error(`Tailscale didn’t turn it on. It said:\n${r?.out.trim() || 'nothing'}\nIf there’s a link above, open it to allow HTTPS, then start this again.`);
  }
  save({ ...conf, address });
  say(`\nDone. Now:\n  1. Close Vanta’s window and open it again.\n  2. On your ${MAC ? 'phone, iPad or other Mac' : 'Mac, phone or iPad'}, install Tailscale and sign in to the same account as here.\n  3. Open ${address} there and tap Ask to join.\n  4. Say yes on this ${BOX}, in Vanta under Settings, Devices.`); return address;
}
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { await connect({ local: process.env.VANTA_LOCAL || path.join(import.meta.dirname, '..', 'local'), off: process.argv.includes('--off'), ask: async (q) => /^\s*y(es)?\s*$/i.test(await rl.question(q)) }); } catch (e) { console.log('\n' + e.message); process.exitCode = 1; } finally { rl.close(); }
}
