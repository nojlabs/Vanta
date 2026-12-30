// Strata as the engine on a Mac. An engine is one file like this one, so another can take its place without touching the installer:
//   files     what the installer downloads for it, pinned        minimum   the least memory, in GB
//   models    what it can run, best first for each Mac: memory (needed, GB), size (download), room (disk beyond that), license
//   context   how much a chat can hold on this Mac
//   note      something to know first on this Mac, or nothing          ready   whether a model is already set up
//   setUp     gets the model ready and returns { command, env, conf, sees }: how llama-swap starts it, what goes in config.json,
//             and whether it can look at pictures
import fs from 'node:fs'; import path from 'node:path';
import { PARTS, program, strataEnv, strataRun, load } from '../setup.mjs';
const part = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'mac-parts.json'), 'utf8')).strata;
const known = (id, memory, best) => { const m = PARTS.models.find((x) => x.id === id); return { ...m, memory, best, room: m.extra }; };

// On a Mac, Strata keeps its files where the XDG_ names say, and otherwise in the person's own ~/.local and ~/.config. All of it stays in Vanta's folder.
const homes = (home) => ({ XDG_DATA_HOME: path.join(home, 'data'), XDG_STATE_HOME: path.join(home, 'state'), XDG_CONFIG_HOME: path.join(home, 'config'), XDG_CACHE_HOME: path.join(home, 'cache') });
export const settings = (at, model) => path.join(homes(at('parts', 'strata')).XDG_DATA_HOME, 'strata', 'install', `strata-qwen4-35b-a3b-${model.build.toLowerCase()}.json`);
export default {
  id: 'strata', name: 'Strata', files: [part], minimum: 16,
  // A Mac lends its graphics about three quarters of its memory. What doesn't fit there, Strata reads from the disk again and again, which is slower.
  // 32 GB: people run models of this size. 24 GB: people had crashes and wrong answers. 16 GB: only Compact was reported to work (16 tokens a second,
  // Strata's change 11766). None of this was measured by us yet.
  models: [known('qwen4-uncensored-large', 48, true), known('qwen4-uncensored', 32, true), known('qwen4-compact', 16, true), known('qwen4-uncensored-small', 24), known('qwen4-ultra', 48), known('qwen4-balanced', 36)],
  context: (memory) => memory >= 48 ? 131072 : memory >= 32 ? 65536 : memory >= 24 ? 32768 : 16384,
  note: (memory) => memory >= 32 ? '' : `This Mac has ${memory} GB of memory, and 32 GB is what this chat model really wants. It may be slow, or stop now and then. Close other programs while you use Vanta.`,
  /** Whether this model is already set up here. */
  ready: (at, model) => fs.existsSync(settings(at, model)),
  async setUp({ at, unpacked, model, context, say, show, saved }) {
    const home = at('parts', 'strata'), folder = program(unpacked); if (!folder) throw new Error('Strata’s download is missing its main file.');
    for (const n of ['data', 'state', 'config', 'cache', 'home', 'tmp']) fs.mkdirSync(path.join(home, n), { recursive: true });
    const env = (shut) => ({ ...strataEnv(home, shut), ...homes(home), TMPDIR: path.join(home, 'tmp') }), config = settings(at, model);
    const strata = { python: path.join(folder, 'python', 'bin', 'python3'), folder, env: env(), models: { [model.id]: config } };
    const check = await strataRun(strata, ['install', '--family', 'qwen4-35b-a3b', '--check']); if (check.code) throw new Error(`Strata says it can’t run on this Mac:\n${check.out.trim().split('\n').slice(-12).join('\n')}`);
    say('Strata checked this Mac: it can run here.\n\nNow Strata gets its engine and the chat model. This is the big part. If it stops, start this again and it goes on where it was.\n');
    // Draft layer off: on Macs it can stop the engine mid-answer (Strata issue 12423, fix in their PR 12415, not in 0.2.47). Turn on once that ships.
    const get = () => strataRun(strata, ['install', '--family', 'qwen4-35b-a3b', '--model', model.build, ...(model.uncensored ? [] : ['--ple', 'q4']), '--mtp', 'off', '--kv', 'int8', '--vision', 'gpu', '--context', String(context), '--port', '8080', '--data-dir', at('models'), '--source', 'huggingface', '--feed', part.feed, '--no-start', '--yes'], show), sees = () => !!load(config)?.vision;
    const set = await get(); if (set.code || !fs.existsSync(config)) throw new Error('Strata couldn’t finish setting up the chat model. The reason is just above. Start this again, everything it already got is kept.');
    if (!sees()) { say('The part that looks at pictures didn’t arrive. Trying again.'); await get(); }
    strata.env = env(true); // from here on it can't go online
    return { command: [strata.python, path.join(folder, 'serve', 'server.py'), '--engine', 'strata', '--config', config, '--host', '127.0.0.1', '--port', '${PORT}', '--any-model', '--offline', '--no-api-key', '--slot-save-path', saved], env: strata.env, conf: { strata }, sees: sees() };
  },
};
