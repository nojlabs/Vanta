// Small copies of pictures, and a still of each video, so a chat or the gallery scrolls smoothly on every device.
// Made once, kept in local/small, and thrown away together with the picture. The full file only loads when you open it.
import fs from "node:fs"; import fsp from "node:fs/promises"; import path from "node:path"; import { spawn } from "node:child_process"; import { createHash } from "node:crypto"; import { smaller } from "../engine/photo.mjs";
export const SIDES = [480, 1200];
const VIDEO = /\.(mp4|webm|mov|m4v)$/i, PY = `import sys
from PIL import Image, ImageOps
src, out, side, video = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4] == '1'
if video:
    import av
    with av.open(src) as v: im = next(v.decode(video=0)).to_image()
else: im = ImageOps.exif_transpose(Image.open(src))
if im.mode not in ('RGB', 'RGBA'): im = im.convert('RGBA' if 'transparency' in im.info or im.mode in ('LA', 'PA') else 'RGB')
im.thumbnail((side, side), Image.LANCZOS); im.save(out, 'WEBP', quality=84, method=2)`;
export function makeSmall(dir, python) {
  const making = new Map(), waiting = []; let going = 0; const sum = (f) => createHash("sha1").update(f.toLowerCase()).digest("hex");
  const turn = async (job) => { if (going >= 2) await new Promise((ok) => waiting.push(ok)); going++; try { return await job(); } finally { going--; waiting.shift()?.(); } };
  const run = (exe, args) => new Promise((ok) => { const c = spawn(exe, args, { windowsHide: true, stdio: "ignore", timeout: 20000 }); c.on("error", () => ok(false)); c.on("close", (code) => ok(code === 0)); });
  /** The small copy's path, or null when there's none to be had: then the full file is sent. */
  async function small(file, side) {
    const video = VIDEO.test(file); if (!SIDES.includes(side) || !video && !/\.(png|jpe?g|webp)$/i.test(file)) return null;
    const st = await fsp.stat(file).catch(() => null); if (!st || !video && st.size < 150000) return null;
    const to = path.join(dir, `${sum(file)}-${Math.round(st.mtimeMs)}-${st.size}-${side}`); if (making.has(to)) return making.get(to);
    for (const e of [".webp", ".jpg"]) if (fs.existsSync(to + e)) return to + e;
    const p = turn(async () => {
      await fsp.mkdir(dir, { recursive: true }); const part = to + ".part";
      if (python() && await run(python(), ["-I", "-c", PY, file, part, String(side), video ? "1" : "0"]) && fs.existsSync(part)) { await fsp.rename(part, to + ".webp"); return to + ".webp"; }
      await fsp.rm(part, { force: true }); if (video) return null;
      const data = (await fsp.readFile(file)).toString("base64"), s = await smaller({ data }, side); if (!s?.data || s.data === data) return null;
      await fsp.writeFile(part, Buffer.from(s.data, "base64")); await fsp.rename(part, to + ".jpg"); return to + ".jpg";
    }).catch(() => null).finally(() => making.delete(to));
    making.set(to, p); return p;
  }
  /** Forgets the small copies of a picture that's being deleted. */
  async function forget(file) { const s = sum(file); for (const f of await fsp.readdir(dir).catch(() => [])) if (f.startsWith(s)) await fsp.rm(path.join(dir, f), { force: true }).catch(() => {}); }
  return { small, forget };
}
