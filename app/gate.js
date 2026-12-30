'use strict';
// The screen in front of Vanta: letting a new device in, and the phone's lock.
// It only shows things. The PC decides what's open and sends no chats before that.
const home = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const deviceName = () => /iPhone/.test(navigator.userAgent) ? 'iPhone' : iphone ? 'iPad' : /Mac/.test(navigator.userAgent) ? 'Mac' : /Windows/.test(navigator.userAgent) ? 'PC' : 'Phone';
const FACE = iphone ? 'Face ID' : 'fingerprint or face';
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
let shut = null, poll = 0, stayHere = false; // shut: what the screen in front shows now

async function knock(path, data) {
  let r;
  try { r = await fetch('/api/' + path, data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}); } catch { throw Object.assign(new Error('Can’t reach your PC. Check that it’s on and that Tailscale is on here.'), { away: true }); }
  const j = await r.json().catch(() => ({ error: 'Can’t reach Vanta on your PC.' }));
  if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status });
  return j;
}
/** Put a screen in front, with an optional box for a number code. */
function front(kind, title, text, { code, go, more = [] } = {}) {
  shut = kind;
  const say = el('p', { role: 'alert' }), kids = [el('img', { src: '/icon.png', alt: '', width: 72, height: 72 }), el('h1', {}, title), text ? el('p', {}, text) : null];
  let box = null;
  if (code) {
    box = el('input.field', { type: code.show ? 'text' : 'password', inputMode: 'numeric', autocomplete: 'off', maxLength: code.length, 'aria-label': code.label, placeholder: code.label });
    let busy = false;
    box.oninput = async () => {
      box.value = box.value.replace(/\D/g, ''); say.textContent = ''; if (box.value.length < code.length || busy) return;
      busy = true; const v = box.value; try { await go(v); } catch (e) { say.textContent = e.message; box.value = ''; if (e.status === 401) gate(); } busy = false;
    };
    kids.push(box);
  }
  $('gate').replaceChildren(...kids.filter(Boolean), ...more, say); $('gate').hidden = false; document.body.classList.add('gated');
  if (box && !iphone) box.focus();
  return (t) => { say.textContent = t; };
}
function passcode() {
  const first = (note) => front('nopass', 'Choose a passcode', note || '6 numbers, just for Vanta on this device.', { code: { length: 6, label: 'New passcode' }, go: async (a) => {
    front('nopass', 'Type it again', '', { code: { length: 6, label: 'Same passcode' }, go: async (b) => { if (a !== b) return first('Those didn’t match. Try again.'); try { await knock('passcode', { code: a }); } catch (e) { return first(e.message); } offerFace(); } });
  } });
  first();
}
async function canFace() { try { return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; } }
async function offerFace() {
  if (!(await canFace())) return gate();
  const say = front('face', `Use ${FACE}?`, 'Your passcode still works too.', { more: [el('button.main', { onclick: async () => { try { await addFace(); gate(); } catch (e) { say(e.name === 'NotAllowedError' ? 'That was cancelled. You can try again or skip it.' : e.message); } } }, `Turn on ${FACE}`), el('button.q', { onclick: () => gate() }, 'Not now')] });
}
async function addFace() {
  const q = await knock('face-ask', {});
  const c = await navigator.credentials.create({ publicKey: { challenge: bytes(q.challenge), rp: { id: q.site, name: 'Vanta' }, user: { id: new TextEncoder().encode(q.user), name: 'Vanta', displayName: 'Vanta' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' }, timeout: 60000 } });
  await knock('face-add', { id: c.id, client: b64(c.response.clientDataJSON), auth: b64(c.response.getAuthenticatorData()), key: b64(c.response.getPublicKey()), alg: c.response.getPublicKeyAlgorithm() });
}
async function useFace(off) {
  const q = await knock('face-ask', {});
  const c = await navigator.credentials.get({ publicKey: { challenge: bytes(q.challenge), rpId: q.site, allowCredentials: [{ type: 'public-key', id: bytes(q.id), transports: ['internal'] }], userVerification: 'required', timeout: 60000 } });
  await knock('face', { id: c.id, client: b64(c.response.clientDataJSON), auth: b64(c.response.authenticatorData), sig: b64(c.response.signature), off });
}
function locked(me) {
  const wait = me.wait ? `Too many wrong tries. Wait ${me.wait > 60 ? Math.ceil(me.wait / 60) + ' minutes' : me.wait + ' seconds'}.` : '';
  const typed = () => front('locked', 'Vanta', wait, { code: { length: 6, label: 'Passcode' }, go: async (code) => { await knock('unlock', { code }); gate(); }, more: me.face ? [el('button.q', { onclick: () => locked(me) }, `Use ${FACE}`)] : [] });
  if (!me.face) return typed();
  const say = front('locked', 'Vanta', '', { more: [el('button.main', { onclick: async () => { try { await useFace(); gate(); } catch (e) { say(e.name === 'NotAllowedError' ? 'That was cancelled.' : e.message); } } }, `Unlock with ${FACE}`), el('button.q', { onclick: typed }, 'Use passcode')] });
}
/** Turning the lock off needs the passcode or Face ID once more, so nobody else can do it on an open phone. */
function lockOff(me) {
  const back = el('button.q', { onclick: gate }, 'Keep the lock'), done = async () => { await gate(); toast('The lock is off on this device.'); };
  const say = front('off', 'Turn the lock off?', `Then anyone using this ${deviceName()} while it’s unlocked can open Vanta.`, { code: { length: 6, label: 'Passcode' }, go: async (code) => { await knock('unlock', { code, off: true }); done(); },
    more: [me.face ? el('button.main', { onclick: async () => { try { await useFace(true); done(); } catch (e) { say(e.name === 'NotAllowedError' ? 'That was cancelled.' : e.message); } } }, `Use ${FACE}`) : null, back].filter(Boolean) });
}
let looking = null;
/** Ask the PC what this device may see, and show that. */
function gate() { return (looking ||= look().finally(() => { looking = null; })); }
async function look() {
  clearTimeout(poll);
  let me; try { me = await knock('me'); } catch (e) { if (shut === 'open') { $('offline').hidden = false; } else front('away', 'Can’t reach your PC', 'Check that the PC is on and that Tailscale is on here.', { more: [el('button.main', { onclick: gate }, 'Try again')] }); poll = setTimeout(gate, 5000); return; }
  if (me.state === 'open') { const was = shut; shut = 'open'; $('gate').hidden = true; $('gate').replaceChildren(); document.body.classList.remove('gated'); $('offline').hidden = true; if (was !== 'open') begin_app(); else if (!feed) connect(); return; }
  if (shut === 'open') clear_app();
  if (me.state === 'locked') return shut === 'locked' ? undefined : locked(me);
  if (me.state === 'nopass') return shut === 'nopass' ? undefined : passcode();
  // On an iPhone the Home Screen icon counts as its own device, so it has to be the one that asks.
  if (iphone && !home && !stayHere) return front('icon', 'Add Vanta to your Home Screen', 'Tap Share, then Add to Home Screen. Then open Vanta from its new icon.', { more: [el('button.q', { onclick: () => { stayHere = true; shut = null; gate(); } }, 'Use it in the browser instead')] });
  if (me.first) return front('setup', 'Set up Vanta', 'Type the 8 numbers from Vanta’s window on your PC.', { code: { length: 8, label: 'Setup code', show: true }, go: async (code) => { await knock('setup', { code, name: deviceName(), lock: iphone || matchMedia('(hover: none)').matches }); gate(); } });
  if (me.state === 'new') return front('new', 'Let this device in?', `You’ll say yes on a device that already uses Vanta.`, { more: [el('button.main', { onclick: async () => { try { await knock('join', { name: deviceName() }); gate(); } catch (e) { toast(e.message); } } }, 'Ask to join')] });
  front('waiting', me.code.replace(/(...)/, '$1 '), 'On a device that already uses Vanta, go to Settings and allow the one showing this code.'); poll = setTimeout(gate, 3000);
}
const check = () => { if (!document.hidden && shut === 'open') gate(); };
// While it's on screen, tell the PC it's still in use. Otherwise the PC locks it after 5 minutes.
setInterval(check, 60000);
let left = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { left = Date.now(); return; }
  if (shut !== 'open') return void (shut !== 'nopass' && shut !== 'face' && gate());
  // Cover the chats until the PC says it's still open, if it has been a while.
  if (Date.now() - left > 60000) { document.body.classList.add('gated'); gate().finally(() => { if (shut === 'open') document.body.classList.remove('gated'); }); } else gate();
  lost = true; connect();
});
