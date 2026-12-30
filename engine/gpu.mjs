// The graphics card is shared: one chat model or ComfyUI at a time. Every llama-swap in the settings is looked after here,
// Another app's answer is never cut off: this waits for it to finish.
import fs from "node:fs";
import path from "node:path";
const conf = () => { try { return JSON.parse(fs.readFileSync(path.join(process.env.VANTA_LOCAL, "config.json"), "utf8")); } catch { return {}; } };
export const swaps = () => (conf().swaps || []).map((u) => u.replace(/\/+$/, ""));
const get = async (u, ms = 5000) => (await fetch(u, { signal: AbortSignal.timeout(ms) })).json(), nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
const running = async (u) => { try { return (await get(`${u}/running`)).running || []; } catch { return []; } };
const slot = (u, m, action) => `${u}/upstream/${encodeURIComponent(m)}/slots/0?action=${action}`, file = (m) => JSON.stringify({ filename: `vanta-fresh_${m.replace(/[^\w.-]+/g, "_")}.chat.bin` });
const answering = async (u, m) => { if (m.state === "starting") return true; if (m.state !== "ready") return false; try { return (await get(`${u}/upstream/${encodeURIComponent(m.model)}/slots`)).some((s) => s.is_processing); } catch { return false; } };
/** Waits until nobody is using the models at these addresses. */
async function quiet(list, signal, note) {
  for (let i = 0; ; i++) {
    signal?.throwIfAborted(); let busy = false; for (const u of list) for (const m of await running(u)) busy ||= await answering(u, m);
    if (!busy) return; if (i > 300) throw new Error("The chat model has been busy with another answer for 10 minutes, so this didn't start."); note?.("Waiting for another answer to finish"); await nap(2000);
  }
}
/** Unloads the models at one address, and checks that they're really gone. */
async function unload(u, signal) {
  if (!(await running(u)).length) return; const r = await fetch(`${u}/api/models/unload`, { method: "POST", signal }).catch(() => null);
  for (let i = 0; i < 60; i++) { if (!(await running(u)).length) return; await nap(500); } throw new Error(`The chat model didn't make room on the graphics card${r && !r.ok ? ` (error ${r.status})` : ""}.`);
}
let saved = null;
/** Before a picture or video: remembers what the chat model has read, then frees the card. */
export async function makeRoom(signal, note) {
  saved = null; const all = swaps(); await quiet(all, signal, note);
  for (const u of all) for (const m of await running(u)) if (m.state === "ready") try { const r = await fetch(slot(u, m.model, "save"), { method: "POST", headers: { "Content-Type": "application/json" }, body: file(m.model), signal: AbortSignal.timeout(30000) }); if (r.ok && (await r.json()).n_saved > 2000) saved = { u, model: m.model }; } catch {}
  for (const u of all) await unload(u, signal);
}
/** Before a message to a model: frees the card from the other engine, and loads back what was remembered. */
export async function takeCard(base, model, signal, note) {
  const all = swaps(), mine = all.find((u) => base.startsWith(u)), others = all.filter((u) => u !== mine); if (!mine) return;
  if (others.length && (await Promise.all(others.map(running))).some((l) => l.length)) { await quiet(others, signal, note); for (const u of others) await unload(u, signal); }
  const was = saved; saved = null; if (!was || was.u !== mine || was.model !== model || (await running(mine)).length) return;
  try { await (await fetch(slot(mine, model, "restore"), { method: "POST", headers: { "Content-Type": "application/json" }, body: file(model), signal: AbortSignal.any([AbortSignal.timeout(180000), ...(signal ? [signal] : [])]) })).text(); } catch {}
}
