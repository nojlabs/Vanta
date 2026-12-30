// Who may open Vanta. Every device is approved once, and phones also have a lock (Face ID or a passcode).
// Only scrambled (hashed) copies of device keys and passcodes are kept. The lock is checked here, not on the phone.
import { inOurWords } from "../engine/host.mjs";
import fs from "node:fs";
import path from "node:path";
import { createHash, createPublicKey, randomBytes, randomInt, scryptSync, timingSafeEqual, verify } from "node:crypto";

const OPEN_MS = Number(process.env.VANTA_LOCK_MS || 5 * 60 * 1000); // locks again after this long without use
const sha = (s) => createHash("sha256").update(s).digest();
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);
const fail = (text, code = 400) => { throw Object.assign(new Error(text), { code }); };
const cleanName = (s) => String(s || "").replace(/[^\p{L}\p{N} '’._-]/gu, "").trim().slice(0, 40) || "Device";

export function makeLock({ folder, port, origin, changed }) {
  const file = path.join(folder, "devices.key.json"), codeFile = path.join(folder, "setup.key.txt");
  const site = new URL(origin), secure = site.protocol === "https:" ? " Secure;" : "";
  let devices = [];
  if (fs.existsSync(file)) devices = JSON.parse(fs.readFileSync(file, "utf8")).devices; // a damaged file stops the start, instead of forgetting who's approved
  const save = () => { fs.writeFileSync(file + ".part", JSON.stringify({ devices }, null, 2), { mode: 0o600 }); fs.renameSync(file + ".part", file); };
  const waiting = new Map(); // id -> a device asking to be let in
  const open = new Map(); // id -> time it locks again
  const asked = new Map(); // id -> the Face ID question it has to sign
  let badSetup = [];

  // The first device has no other device to approve it, so it uses a code that is only on the PC.
  if (!devices.length && !fs.existsSync(codeFile)) fs.writeFileSync(codeFile, String(randomInt(1e8)).padStart(8, "0"), { mode: 0o600 });

  const cookie = (id, secret) => `vanta${port}=${id}.${secret}; HttpOnly;${secure} SameSite=Strict; Path=/; Max-Age=31536000`;
  const make = (name) => { const secret = randomBytes(32).toString("hex"); return { secret, d: { id: randomBytes(9).toString("hex"), name: cleanName(name), hash: sha(secret).toString("hex"), at: Date.now() } }; };
  const tidy = () => { for (const [id, w] of waiting) if (Date.now() - w.at > 10 * 60000) waiting.delete(id); };

  function who(req) {
    const m = new RegExp(`(?:^|;\\s*)vanta${port}=([0-9a-f]+)\\.([0-9a-f]+)`).exec(req.headers.cookie || ""); if (!m) return null;
    tidy();
    const d = devices.find((x) => x.id === m[1]) || waiting.get(m[1]);
    return d && same(Buffer.from(d.hash, "hex"), sha(m[2])) ? d : null;
  }
  const approved = (d) => !!d && devices.includes(d);
  const isOpen = (d) => approved(d) && (!d.lock || (open.get(d.id) || 0) > Date.now());
  const used = (d) => { if (d.lock) open.set(d.id, Date.now() + OPEN_MS); if (Date.now() - (d.seen || 0) > 3600000) { d.seen = Date.now(); save(); } };
  const state = (d) => ({ state: !d ? "new" : !approved(d) ? "waiting" : !d.lock || isOpen(d) ? "open" : d.pass ? "locked" : "nopass",
    first: !devices.length, code: d && !approved(d) ? d.code : undefined, face: !!d?.face, lock: !!d?.lock, wait: d?.until > Date.now() ? Math.ceil((d.until - Date.now()) / 1000) : 0 });

  const known = (d) => approved(d) ? d : fail("This device isn't approved.", 401);
  const opened = (d) => isOpen(d) ? d : fail("Locked.", 423);
  const drop = (d) => { devices = devices.filter((x) => x !== d); waiting.delete(d.id); open.delete(d.id); asked.delete(d.id); save(); changed(); };

  function question(d) { const c = randomBytes(32).toString("base64url"); asked.set(d.id, { c, until: Date.now() + 120000 }); return c; }
  /** What the phone signed: our question, on our address, after Face ID itself said yes. */
  function checkSigned(d, type, client) {
    const q = asked.get(d.id); asked.delete(d.id);
    let c; try { c = JSON.parse(client.toString("utf8")); } catch { fail("Face ID didn't work. Use the passcode."); }
    if (!q || q.until < Date.now() || c.challenge !== q.c || c.type !== type || c.origin !== site.origin) fail("Face ID didn't work. Use the passcode.");
  }
  const checkAuth = (a) => { if (a.length < 37 || !same(a.subarray(0, 32), sha(site.hostname)) || (a[32] & 5) !== 5) fail("Face ID didn't work. Use the passcode."); };

  /** Only after the passcode or Face ID was right. Turning it on again starts with a new passcode. */
  const noLock = (d) => { d.lock = false; delete d.pass; delete d.face; };

  /** Each returns { data, cookie? }. b is what the page sent. */
  const routes = {
    "GET /api/me": (d) => ({ data: state(d) }),
    "POST /api/join": (d, b) => {
      if (d) return { data: state(d) };
      if (!devices.length) fail(inOurWords("Set up your first device with the code on the PC."));
      tidy(); if (waiting.size >= 5) fail("Too many devices are asking. Try again in a few minutes.", 429);
      const n = make(b.name); n.d.code = String(randomInt(1e6)).padStart(6, "0"); waiting.set(n.d.id, n.d); changed();
      return { data: state(n.d), cookie: cookie(n.d.id, n.secret) };
    },
    "POST /api/setup": (d, b) => {
      if (devices.length) fail("Vanta is already set up.");
      badSetup = badSetup.filter((t) => Date.now() - t < 15 * 60000); if (badSetup.length >= 5) fail("Too many tries. Wait 15 minutes.", 429);
      const right = fs.readFileSync(codeFile, "utf8").trim();
      if (!same(sha(String(b.code || "").replace(/\D/g, "")), sha(right))) { badSetup.push(Date.now()); fail("That code isn't right."); }
      const n = make(b.name); n.d.lock = !!b.lock; devices.push(n.d); save(); fs.rmSync(codeFile, { force: true });
      return { data: state(n.d), cookie: cookie(n.d.id, n.secret) };
    },
    "POST /api/passcode": (d, b) => {
      known(d); if (d.pass) opened(d);
      const code = String(b.code || ""); if (!/^\d{6}$/.test(code)) fail("Use 6 numbers.");
      if (/^(\d)\1+$/.test(code) || "01234567890".includes(code) || "09876543210".includes(code)) fail("That one is too easy to guess.");
      const salt = randomBytes(16); d.pass = { salt: salt.toString("hex"), hash: scryptSync(code, salt, 32).toString("hex") }; d.bad = 0; d.until = 0; save(); used(d);
      return { data: state(d) };
    },
    "POST /api/unlock": (d, b) => {
      known(d); if (!d.pass) fail("Choose a passcode first.");
      if (d.until > Date.now()) fail("Too many tries. Wait a moment.", 429);
      if (!same(Buffer.from(d.pass.hash, "hex"), scryptSync(String(b.code || ""), Buffer.from(d.pass.salt, "hex"), 32))) {
        d.bad = (d.bad || 0) + 1;
        if (d.bad >= 10) { drop(d); fail("Too many wrong tries. This device has to be approved again.", 401); }
        if (d.bad >= 5) d.until = Date.now() + 60000 * 2 ** (d.bad - 5);
        save(); fail("That passcode isn't right.", 403);
      }
      d.bad = 0; d.until = 0; if (b.off) noLock(d); save(); used(d); return { data: state(d) };
    },
    "POST /api/lock": (d) => { known(d); open.delete(d.id); changed(); return { data: state(d) }; },
    "POST /api/face-ask": (d) => { known(d); return { data: { challenge: question(d), site: site.hostname, id: d.face?.id || null, user: d.id, name: d.name } }; },
    "POST /api/face-add": (d, b) => {
      opened(d); if (!d.pass) fail("Choose a passcode first.");
      checkSigned(d, "webauthn.create", Buffer.from(String(b.client), "base64url")); checkAuth(Buffer.from(String(b.auth), "base64url"));
      if (![-7, -257].includes(b.alg)) fail("This phone's Face ID can't be used here.");
      createPublicKey({ key: Buffer.from(String(b.key), "base64url"), format: "der", type: "spki" });
      d.face = { id: String(b.id), key: String(b.key) }; save(); return { data: state(d) };
    },
    "POST /api/face": (d, b) => {
      known(d); if (!d.face || b.id !== d.face.id) fail("Face ID isn't set up here. Use the passcode.");
      const client = Buffer.from(String(b.client), "base64url"), auth = Buffer.from(String(b.auth), "base64url");
      checkSigned(d, "webauthn.get", client); checkAuth(auth);
      const key = createPublicKey({ key: Buffer.from(d.face.key, "base64url"), format: "der", type: "spki" });
      if (!verify("sha256", Buffer.concat([auth, sha(client)]), key, Buffer.from(String(b.sig), "base64url"))) fail("Face ID didn't work. Use the passcode.");
      if (b.off) { noLock(d); save(); } used(d); return { data: state(d) };
    },
    "POST /api/lock-on": (d) => { opened(d); d.lock = true; open.delete(d.id); save(); changed(); return { data: state(d) }; },
    "POST /api/face-off": (d) => { opened(d); delete d.face; save(); return { data: state(d) }; },
    "GET /api/devices": (d) => { opened(d); tidy(); return { data: { devices: devices.map((x) => ({ id: x.id, name: x.name, lock: !!x.lock, seen: x.seen || x.at, me: x === d })), waiting: [...waiting.values()].map((w) => ({ id: w.id, name: w.name, code: w.code })) } }; },
    "POST /api/device": (d, b) => {
      opened(d); const w = waiting.get(b.id), x = devices.find((y) => y.id === b.id);
      if (b.allow) { if (!w) fail("That device stopped asking. Try again on it."); waiting.delete(w.id); delete w.code; w.lock = b.lock !== false; w.at = Date.now(); devices.push(w); save(); changed(); }
      else if (w) { waiting.delete(w.id); changed(); }
      else if (x) { if (x === d) fail("You can't remove the device you're using."); drop(x); }
      return { data: {} };
    },
  };
  return { who, isOpen, used, routes, waiting: () => (tidy(), waiting.size) };
}
