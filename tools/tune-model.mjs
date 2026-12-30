// The speed test for the installed chat model, any time after installing. It can also go back to the standard settings.
import fs from 'node:fs'; import path from 'node:path'; import { createInterface } from 'node:readline/promises'; import { ask as strata, busy, off } from './tune.mjs'; import { speedTest, PARTS } from '../installer/setup.mjs';
const L = path.join(import.meta.dirname, '..', 'local'), rl = createInterface({ input: process.stdin, output: process.stdout }), quit = new AbortController(), end = () => quit.abort(new Error('You stopped it.')), yes = async (q) => /^\s*y(es)?\s*$/i.test(await rl.question(q)); rl.on('SIGINT', end); process.on('SIGINT', end);
try {
  const conf = JSON.parse(fs.readFileSync(path.join(L, 'config.json'), 'utf8')), s = conf.strata, id = Object.keys(s?.models || {})[0], model = PARTS.models.find((m) => m.id === id); if (!model) throw new Error('This only works for a model the installer set up.');
  const stop = async () => { const why = await busy(conf); if (why) throw new Error(why); }, now = (await strata(s, ['presets', 'status', s.models[id]])).active;
  if (now?.id && await yes('\nVanta uses settings from an earlier speed test. Go back to the standard ones? Type yes, or press Enter to run the speed test: ')) { await off(s, s.models[id]); console.log('Done, from the next time the chat model loads. To get faster settings again, run the speed test.'); }
  else if (await speedTest({ strata: s, model, say: (t) => console.log(t), ask: yes, stop, signal: quit.signal })) console.log('They count from the next time the chat model loads.');
} catch (e) { console.log(e.message + ' Nothing was changed.'); process.exitCode = 1; } finally { rl.close(); }
