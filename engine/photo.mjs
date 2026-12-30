// Makes a picture small enough for a chat model, with what Windows already has. Other systems, or a picture Windows can't open, get it as it is.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
const SCRIPT = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Drawing;$in=[Convert]::FromBase64String([Console]::In.ReadToEnd());$i=[Drawing.Image]::FromStream((New-Object IO.MemoryStream(,$in)));
if($i.PropertyIdList -contains 274){switch([BitConverter]::ToInt16($i.GetPropertyItem(274).Value,0)){3{$i.RotateFlip(2)}6{$i.RotateFlip(1)}8{$i.RotateFlip(3)}}}
$k=[Math]::Min(1.0,[double]$env:VANTA_SIDE/[Math]::Max($i.Width,$i.Height));$b=New-Object Drawing.Bitmap([int][Math]::Max(1,$i.Width*$k)),([int][Math]::Max(1,$i.Height*$k));$g=[Drawing.Graphics]::FromImage($b);$g.Clear([Drawing.Color]::White);$g.InterpolationMode=7;$g.PixelOffsetMode=2;$g.DrawImage($i,0,0,$b.Width,$b.Height)
$p=New-Object Drawing.Imaging.EncoderParameters 1;$p.Param[0]=New-Object Drawing.Imaging.EncoderParameter([Drawing.Imaging.Encoder]::Quality,[long]82);$o=New-Object IO.MemoryStream;$b.Save($o,([Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|?{$_.MimeType -eq 'image/jpeg'}),$p);[Console]::Out.Write([Convert]::ToBase64String($o.ToArray()))`;
const done = new Map();
export function smaller(b, side = 768) {
  if (process.platform !== "win32" || b.data.length < 60000) return Promise.resolve(b); const key = createHash("sha1").update(b.data).digest("hex") + side; if (done.has(key)) return done.get(key);
  const p = new Promise((ok) => { let out = ""; const c = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: 20000, env: { ...process.env, VANTA_SIDE: String(side) } });
    c.stdout.on("data", (d) => { out += d; }); c.on("error", () => ok(b)); c.stdin.on("error", () => {}); c.on("close", (code) => ok(code === 0 && out.length > 100 ? { type: "image", mimeType: "image/jpeg", data: out.trim() } : b)); c.stdin.end(b.data); });
  done.set(key, p); return p;
}
