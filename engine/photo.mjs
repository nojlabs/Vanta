// Makes a picture small enough for a chat model, with what Windows or macOS already has. Other systems, or a picture it can't open, get it as it is.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fsp from "node:fs/promises"; import os from "node:os"; import path from "node:path"; import { MAC } from "./host.mjs";
const SCRIPT = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Drawing;$in=[Convert]::FromBase64String([Console]::In.ReadToEnd());$i=[Drawing.Image]::FromStream((New-Object IO.MemoryStream(,$in)));
if($i.PropertyIdList -contains 274){switch([BitConverter]::ToInt16($i.GetPropertyItem(274).Value,0)){3{$i.RotateFlip(2)}6{$i.RotateFlip(1)}8{$i.RotateFlip(3)}}}
$k=[Math]::Min(1.0,[double]$env:VANTA_SIDE/[Math]::Max($i.Width,$i.Height));$b=New-Object Drawing.Bitmap([int][Math]::Max(1,$i.Width*$k)),([int][Math]::Max(1,$i.Height*$k));$g=[Drawing.Graphics]::FromImage($b);$g.Clear([Drawing.Color]::White);$g.InterpolationMode=7;$g.PixelOffsetMode=2;$g.DrawImage($i,0,0,$b.Width,$b.Height)
$p=New-Object Drawing.Imaging.EncoderParameters 1;$p.Param[0]=New-Object Drawing.Imaging.EncoderParameter([Drawing.Imaging.Encoder]::Quality,[long]82);$o=New-Object IO.MemoryStream;$b.Save($o,([Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|?{$_.MimeType -eq 'image/jpeg'}),$p);[Console]::Out.Write([Convert]::ToBase64String($o.ToArray()))`;
/** How a photo was held, from its own notes: 1 is upright. sips turns nothing by itself. */
export function held(b) {
  if (b.readUInt16BE(0) !== 0xffd8) return 1;
  for (let i = 2; i + 10 < b.length && b[i] === 0xff && b[i + 1] !== 0xda; i += 2 + b.readUInt16BE(i + 2)) {
    if (b[i + 1] !== 0xe1 || b.toString("latin1", i + 4, i + 8) !== "Exif") continue;
    try { const t = i + 10, le = b.toString("latin1", t, t + 2) === "II", n2 = (o) => le ? b.readUInt16LE(o) : b.readUInt16BE(o), at = t + (le ? b.readUInt32LE(t + 4) : b.readUInt32BE(t + 4)); for (let k = 0; k < n2(at); k++) if (n2(at + 2 + 12 * k) === 0x112) return n2(at + 10 + 12 * k); } catch {} return 1;
  }
  return 1;
}
/** The same JPEG without its notes, so nothing turns it a second time. */
export function bare(b) {
  const out = [b.subarray(0, 2)]; let i = 2; if (b.readUInt16BE(0) !== 0xffd8) return b;
  while (i + 4 < b.length && b[i] === 0xff && b[i + 1] !== 0xda) { const end = i + 2 + b.readUInt16BE(i + 2); if (b[i + 1] !== 0xe1) out.push(b.subarray(i, end)); i = end; }
  return Buffer.concat([...out, b.subarray(i)]);
}
const sips = (args) => new Promise((ok, no) => { let out = ""; const c = spawn("sips", args, { stdio: ["ignore", "pipe", "ignore"], timeout: 20000 }); c.stdout.on("data", (d) => { out += d; }); c.on("error", no); c.on("close", (code) => code === 0 ? ok(out) : no(new Error("sips"))); });
async function onMac(b, side) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vanta-photo-"));
  try {
    const data = Buffer.from(b.data, "base64"), from = path.join(dir, "in"), to = path.join(dir, "out.jpg"); await fsp.writeFile(from, data, { mode: 0o600 });
    const size = (await sips(["-g", "pixelWidth", "-g", "pixelHeight", from])).match(/pixel(?:Width|Height): (\d+)/g)?.map((x) => +x.split(" ")[1]) || [], turn = { 3: "180", 6: "90", 8: "270" }[held(data)];
    await sips(["-s", "format", "jpeg", "-s", "formatOptions", "82", ...(turn ? ["-r", turn] : []), ...(Math.max(...size) > side ? ["-Z", String(side)] : []), from, "--out", to]);
    return { type: "image", mimeType: "image/jpeg", data: bare(await fsp.readFile(to)).toString("base64") };
  } catch { return b; } finally { await fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
const done = new Map();
export function smaller(b, side = 768) {
  if (!MAC && process.platform !== "win32" || b.data.length < 60000) return Promise.resolve(b); const key = createHash("sha1").update(b.data).digest("hex") + side; if (done.has(key)) return done.get(key);
  const p = MAC ? onMac(b, side) : new Promise((ok) => { let out = ""; const c = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: 20000, env: { ...process.env, VANTA_SIDE: String(side) } });
    c.stdout.on("data", (d) => { out += d; }); c.on("error", () => ok(b)); c.stdin.on("error", () => {}); c.on("close", (code) => ok(code === 0 && out.length > 100 ? { type: "image", mimeType: "image/jpeg", data: out.trim() } : b)); c.stdin.end(b.data); });
  done.set(key, p); return p;
}
