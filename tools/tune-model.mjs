// The speed test for a chat model on this PC, any time after installing. It can also go back to the standard settings.
import fs from 'node:fs'; import path from 'node:path'; import { createInterface } from 'node:readline/promises'; import { busy, off, status } from './tune.mjs'; import { speedTest, PARTS } from '../installer/setup.mjs';
const L = process.env.VANTA_LOCAL || path.join(import.meta.dirname, '..', 'local'), load = (n) => JSON.parse(fs.readFileSync(path.join(L, n), 'utf8')), rl = createInterface({ input: process.stdin, output: process.stdout }), quit = new AbortController(), end = () => quit.abort(new Error('You stopped it.')), yes = async (q) => /^\s*y(es)?\s*$/i.test(await rl.question(q)); rl.on('SIGINT', end); process.on('SIGINT', end);
try {
  const conf = load('config.json'), s = conf.strata, ids = Object.keys(s?.models || {}); if (!ids.length) throw new Error('There’s no chat model yet. Run the installer first.');
  let names = {}; try { for (const p of Object.values(load('models.json').providers)) for (const m of p.models) names[m.id] = m.name; } catch {}
  const list = ids.map((id) => PARTS.models.find((m) => m.id === id) || { id, name: names[id] || id }); let model = list[0];
  if (list.length > 1) { console.log('\nWhich chat model?'); list.forEach((m, i) => console.log(`  ${i + 1}. ${m.name}`)); const n = (await rl.question('Type its number, or press Enter for 1: ')).trim(); model = list[n ? n - 1 : 0]; if (!model) throw new Error('That number isn’t in the list.'); }
  const stop = async () => { const why = await busy(conf); if (why) throw new Error(why); }, now = (await status(s, s.models[model.id])).active;
  if (now?.id && await yes('\nVanta uses settings from an earlier speed test. Go back to the standard ones? Type yes, or press Enter to run the speed test: ')) { await off(s, s.models[model.id]); console.log('Done, from the next time the chat model loads. To get faster settings again, run the speed test.'); }
  else if (await speedTest({ strata: s, model, say: (t) => console.log(t), ask: yes, stop, signal: quit.signal })) console.log('They count from the next time the chat model loads.');
} catch (e) { console.log(e.message + ' Nothing was changed.'); process.exitCode = 1; } finally { rl.close(); }
