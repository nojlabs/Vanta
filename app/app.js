'use strict';
const $ = (id) => document.getElementById(id);
/** el('button.q', {onclick}, 'text', child) */
function el(spec, props, ...kids) {
  const [tag, ...cls] = spec.split('.'), e = document.createElement(tag);
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) if (v === undefined || v === null) continue; else if (k in e && !k.startsWith('aria')) e[k] = v; else e.setAttribute(k, v);
  e.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return e;
}
const still = matchMedia('(prefers-reduced-motion: reduce)'), small = matchMedia('(max-width: 760px)'), touch = matchMedia('(hover: none)');
async function api(path, data) {
  let r;
  try { r = await fetch('/api/' + path, data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}); } catch { throw new Error('Can’t reach your PC. Check that it’s on and that Tailscale is on here.'); }
  const j = await r.json().catch(() => ({ error: 'Something went wrong.' }));
  if (r.status === 423 || r.status === 401) gate();
  if (!r.ok) throw new Error(j.error);
  return j;
}
const media = (p) => '/media?path=' + encodeURIComponent(p);
/** A small copy, so scrolling stays smooth; the full file loads when it's opened. A video shows a still, or itself when there's none. */
const little = (p, side = 1200) => media(p) + '&small=' + side;
const thumb = (p) => el('img', { src: little(p, 480), alt: '', loading: 'lazy', decoding: 'async', onerror: isVideo(p) ? (e) => e.target.replaceWith(el('video', { src: media(p) + '#t=0.1', muted: true, preload: 'metadata' })) : null });
const isVideo = (p) => /\.(mp4|webm|mov)$/i.test(p), isSound = (p) => /\.(wav|mp3|flac)$/i.test(p);
const S = { adding: [], chat: null, items: [], busy: false, status: null, model: null, models: [], settings: { models: {} }, photos: [], chats: [], fresh: new Set(), pc: 'checking', places: {}, awake: {}, waiting: 0, tokens: null, level: null, back: null, more: [], folder: null, pastes: [], queue: [], next: [], own: null, pi: true, gone: new Set(), speed: null, stats: null };
/** The switches in Settings, and what they are until they're changed. Same list as in server.mjs. */
const START_AT = { updates: true, autoName: true, followUps: true, queue: true, foldSteps: true, foldCode: true, sendKey: 'enter', pasteFile: true, web: 'auto', instructions: '' };
const pref = (k) => S.settings[k] ?? START_AT[k];
/** This chat's own settings. A new chat keeps them here until its first message is sent. */
const own = () => (S.chat ? S.settings.chats?.[S.chat] : S.own) || {};

// ---------------------------------------------------------------- names
const SHORT = [[/qwen4.*fast/i, 'Qwen4 FAST', 'Everyday'], [/qwen4/i, 'Qwen4', 'Best answers'], [/gemma4-26b/i, 'Gemma 26B', 'Writing'], [/muse/i, 'Muse Glimmer', 'Coding'], [/nemochonk/i, 'NemoChonk', 'Hard questions'], [/gemma4-31b/i, 'Gemma 31B SLOW', 'Backup']];
const short = (m) => SHORT.find(([re]) => re.test(m.id)) || [null, (m.name || m.id).replace(/\s*\(.*\)$/, ''), ''];
const modelNow = () => S.models.find((m) => m.id === S.model) || S.models[0];

// ---------------------------------------------------------------- text with formatting, always escaped
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function inline(s) {
  const keep = [], hold = (h) => `\u0001${keep.push(h) - 1}\u0001`;
  s = s.replace(/\u0001/g, '').replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, t, c) => hold(`<code>${esc(c.trim())}</code>`));
  s = s.replace(/!?\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => hold(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>`));
  s = s.replace(/https?:\/\/[^\s<>()\u0001]+[^\s<>().,;:!?'"\u0001]/g, (u) => hold(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>`));
  s = esc(s).replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>').replace(/(^|[^\w*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\w*])/g, '$1<em>$2</em>').replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<s>$1</s>');
  for (let n = 0; n < 3; n++) s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => keep[i]);
  return s;
}
/** Markdown to a list of HTML blocks, so only the block that changed is drawn again while a reply comes in. */
function blocks(src, live) {
  const L = src.replace(/\r/g, '').split('\n'), out = [];
  const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const list = (rows) => {
    const build = (i, depth) => {
      const ol = /\d/.test(rows[i].mark); let h = ol ? `<ol start="${parseInt(rows[i].mark, 10)}">` : '<ul>';
      while (i < rows.length && rows[i].in >= depth) {
        h += '<li>' + inline(rows[i].text); i++;
        if (i < rows.length && rows[i].in > depth) { const [sub, j] = build(i, rows[i].in); h += sub; i = j; }
        h += '</li>';
      }
      return [h + (ol ? '</ol>' : '</ul>'), i];
    };
    let h = '', i = 0; while (i < rows.length) { const [x, j] = build(i, rows[i].in); h += x; i = j; } return h;
  };
  for (let i = 0; i < L.length;) {
    const s = L[i]; let m;
    if (!s.trim()) { i++; continue; }
    if ((m = /^\s*(```+|~~~+)\s*([\w+#.-]*)/.exec(s))) {
      const body = []; i++;
      while (i < L.length && !L[i].trim().startsWith(m[1])) body.push(L[i++]);
      i++; const long = !live && body.length > 16 && pref('foldCode');
      out.push(`<div class="code${long ? ' long' : ''}"><div><span>${esc(m[2] || 'text')}</span><button class="q" data-copy>Copy code</button></div><pre><code>${esc(body.join('\n'))}</code></pre>${long ? `<button class="q" data-all="${body.length}">Show all ${body.length} lines</button>` : ''}</div>`); continue;
    }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(s))) { const h = m[1].length < 3 ? 'h3' : 'h4'; out.push(`<${h}>${inline(m[2])}</${h}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(s)) { out.push('<hr>'); i++; continue; }
    if (/^\s*>/.test(s)) { const b = []; while (i < L.length && /^\s*>/.test(L[i])) b.push(L[i++].replace(/^\s*>\s?/, '')); out.push(`<blockquote>${inline(b.join('\n')).replace(/\n/g, '<br>')}</blockquote>`); continue; }
    if (s.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(L[i + 1] || '')) {
      const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim())), head = cells(s); i += 2; let h = '';
      while (i < L.length && L[i].includes('|')) h += '<tr>' + cells(L[i++]).map((c) => `<td>${c}</td>`).join('') + '</tr>';
      out.push(`<div class="tbl"><table><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr>${h}</table></div>`); continue;
    }
    if (item.test(s)) {
      const rows = [];
      while (i < L.length) {
        if ((m = item.exec(L[i]))) { rows.push({ in: m[1].replace(/\t/g, '    ').length, mark: m[2], text: m[3] }); i++; }
        else if (L[i].trim() && /^\s+/.test(L[i])) rows[rows.length - 1].text += ' ' + L[i++].trim();
        else if (!L[i].trim() && item.test(L[i + 1] || '')) i++;
        else break;
      }
      out.push(list(rows)); continue;
    }
    const p = [s]; i++;
    while (i < L.length && L[i].trim() && !/^\s*(```|~~~|#{1,6}\s|>)/.test(L[i]) && !item.test(L[i])) p.push(L[i++]);
    out.push(`<p>${inline(p.join('\n')).replace(/\n/g, '<br>')}</p>`);
  }
  return out;
}
function paint(box, text, live) {
  const next = blocks(text, live), old = box._b || [];
  next.forEach((h, i) => {
    if (old[i] === h) return;
    const t = document.createElement('template'); t.innerHTML = h; const n = t.content.firstChild;
    if (box.children[i]) box.children[i].replaceWith(n); else { if (live) n.classList.add('fade'); box.append(n); }
  });
  while (box.children.length > next.length) box.lastChild.remove();
  box._b = next;
}

// ---------------------------------------------------------------- small icon buttons
const ICON = {
  copy: '<rect x="6" y="6" width="9" height="9" rx="2"/><path d="M12 6V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v5a2 2 0 0 0 2 2h1"/>', again: '<path d="M15 4v4h-4M14.600 8A6 6 0 1 0 15 10"/>',
  read: '<path d="M3 7v4h2.500L9 14V4L5.500 7zM11.500 6.500a3.500 3.500 0 0 1 0 5M13.500 4.500a6.300 6.300 0 0 1 0 9"/>', quiet: '<rect x="5" y="5" width="8" height="8" rx="1.500"/>',
  edit: '<path d="M4 14l.6-3L12 3.600 14.400 6 7 13.400z"/>', keep: '<path d="M5 2.500h8v13l-4-3-4 3z"/>', time: '<circle cx="9" cy="9" r="6"/><path d="M9 5.500V9l2.300 1.500"/>', speed: '<path d="M3.300 13a6.500 6.500 0 1 1 11.400 0M9 10.500l3-3.500"/>', size: '<path d="M9 3l6 3-6 3-6-3zM3 9l6 3 6-3M3 12l6 3 6-3"/>',
};
const icon = (name, n = 16) => { const t = document.createElement('template'); t.innerHTML = `<svg width="${n}" height="${n}" viewBox="0 0 18 18" aria-hidden="true">${ICON[name]}</svg>`; return t.content.firstChild; };
const tap = (name, label, go) => el('button.q.tap', { 'aria-label': label, title: label, onclick: go }, icon(name));
/** How long an answer took, how fast it was written and how long it is. Older answers only know their length. */
const cost = (s) => !s?.out ? [] : [s.ms ? el('span.cost', {}, icon('time', 14), (s.ms / 1000).toFixed(1) + ' s') : null, s.rate ? el('span.cost', {}, icon('speed', 14), s.rate.toFixed(s.rate < 100 ? 1 : 0) + ' tokens/s') : null, el('span.cost', {}, icon('size', 14), s.out.toLocaleString() + ' tokens')];

// ---------------------------------------------------------------- pictures
const LABEL = { generate_image: 'Making the picture', edit_image: 'Editing the photo', generate_video: 'Making the video', fix_feet: 'Fixing the picture', face_swap: 'Swapping the face', head_swap: 'Swapping the head', head_swap_video: 'Swapping the head in the video', talking_head: 'Making them talk' };
const RATIO = { square: '1', portrait: '832/1216', landscape: '1216/832', wide: '1344/768', tall: '768/1344' };
function progress(text) {
  const step = /step (\d+)\/(\d+)/.exec(text), ahead = /(\d+) jobs? ahead/.exec(text);
  return { pct: step ? Math.min(100, Math.round(100 * step[1] / step[2])) : null, wait: ahead ? `Waiting for ${ahead[1]} other job${ahead[1] === '1' ? '' : 's'}` : null };
}
const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function shotsOf(items) {
  const out = [], add = (x) => { if (!out.some((o) => o.file === x.file)) out.push(x); };
  for (const m of items) {
    if (m.who === 'me') for (const p of m.photos || []) add({ file: p });
    if (m.files) { if (m.from) add({ file: m.from }); for (const f of m.files) if (!isSound(f)) add({ file: f, before: !isVideo(f) && m.name !== 'generate_image' ? m.from : null, tool: m }); }
  }
  return out.filter((x) => !S.gone.has(x.file)).map((x) => x.before && S.gone.has(x.before) ? { ...x, before: null } : x);
}
/** Moves pictures or videos to the "deleted" folder on the PC, with a way back. */
async function trash(files) {
  const r = await api('trash', { files }), n = r.gone.length, what = n === 1 ? (isVideo(r.gone[0]) ? 'Video' : 'Picture') + ' deleted.' : `${n} deleted.`;
  const why = [r.used ? `${r.used === 1 ? 'One is' : r.used + ' are'} being used right now.` : '', r.other ? `${r.other === 1 ? 'One' : r.other} couldn’t be deleted.` : ''].filter(Boolean).join(' ');
  toast([n ? what : '', why].filter(Boolean).join(' '), n ? { name: 'Undo', go: () => api('untrash', { id: r.id }).then((u) => toast(u.back.length === n ? n === 1 ? 'It’s back.' : 'They’re back.' : 'Some couldn’t be put back.')).catch((e) => toast(e.message)) } : null);
  return r;
}
function actions(x) {
  const a = [el('a.q', { href: media(x.file) + '&save', download: '' }, 'Save')], b = (t, f) => a.push(el('button.q', { onclick: f }, t));
  if (x.tool) b('Another one', () => again(x));
  if (!isVideo(x.file)) { b('Edit', () => begin('', [x.file])); b('Make it a video', () => submit('Make a video from this picture, with gentle, natural movement.', [x.file])); }
  if (x.before) b('Compare', () => show(x.file, true));
  return a;
}
const again = (x) => submit(`Try again\n\n[Redo: call ${x.tool.name} again with exactly the same settings that made ${x.file.replace(/[\]\n]/g, '')}, but without a seed, so it comes out different]`, []);
let fromGallery = false;
function show(file, compare) {
  const all = shotsOf(S.items), x = all.find((s) => s.file === file) || { file }, v = $('view'), had = !v.hidden;
  const frame = el('div', { id: 'frame' }, isVideo(file) ? el('video', { src: media(file), controls: true, autoplay: true, loop: true, playsInline: true }) : el('img', { src: media(file), alt: 'Picture' }));
  if (compare && x.before) {
    const old = el('img.before', { src: media(x.before), alt: 'Before the edit' }), cut = el('span.cut'), r = el('input', { type: 'range', min: 0, max: 100, step: .1, 'aria-label': 'Slide between before and after' });
    const move = () => { old.style.clipPath = `inset(0 ${100 - r.value}% 0 0)`; cut.style.left = r.value + '%'; };
    r.value = 50; r.oninput = move; move(); frame.append(old, r, cut);
  }
  const tools = actions(x).filter((b) => b.textContent !== 'Compare');
  if (x.before) tools.push(el('button.q', { 'aria-pressed': String(!!compare), onclick: () => show(file, !compare) }, 'Compare'));
  if (fromGallery) tools.push(el('button.q', { onclick: hide }, 'Go to chat'));
  const row = el('div.tools', {}, ...tools, el('button.q', { onclick: () => {
    const at = all.findIndex((s) => s.file === file), next = all[at + 1] || all[at - 1], keep = [...row.childNodes];
    const yes = el('button.main', { onclick: async () => { yes.disabled = true; const gallery = fromGallery; try { const r = await trash([file]); if (r.gone.length) { if (gallery) backTo(); else if (next) show(next.file); else hide(); return; } } catch (e) { toast(e.message); } row.replaceChildren(...keep); } }, 'Delete'), no = el('button.q', { onclick: () => row.replaceChildren(...keep) }, 'Cancel');
    row.replaceChildren(el('span', {}, `Delete this ${isVideo(file) ? 'video' : 'picture'}?`), yes, no); no.focus({ preventScroll: true });
  } }, 'Delete'));
  const backTo = () => { const lib = fromGallery; hide(); if (lib) library(); }, back = el('button.q.back', { onclick: backTo }, fromGallery ? 'Back to gallery' : 'Back to chat');
  v.className = 'pic'; v.replaceChildren(row, back, el('div', { id: 'stage' }, frame), el('div', { id: 'strip' }, ...(all.length > 1 ? all.map((s, i) => el('button', { 'aria-label': `Version ${i + 1}`, 'aria-current': String(s.file === file), onclick: () => show(s.file) }, thumb(s.file))) : [])));
  v.hidden = false; if (!had) back.focus({ preventScroll: true });
}
function hide() { fromGallery = false; $('view').className = ''; $('view').hidden = true; $('view').replaceChildren(); }

// ---------------------------------------------------------------- messages
const FILES = { pc_list: (a) => 'Looked in ' + a.path, pc_read: (a) => 'Opened ' + base(a.path) + ' on your PC', pc_find: (a) => 'Searched ' + a.folder, pc_write: (a) => 'Wrote ' + base(a.path) + ' on your PC', pc_edit: (a) => 'Edited ' + base(a.path) + ' on your PC', pc_run: (a) => 'Ran on your PC: ' + a.command, pc_get: (a) => 'Copied ' + base(a.path) + ' from your PC', pc_put: (a) => 'Copied ' + base(a.path) + ' to your PC',},
  TOOLS = { ...FILES, ...Object.fromEntries(Object.entries(FILES).map(([k, f]) => ['mac' + k.slice(2), (a) => f(a).replace('your PC', 'your Mac')])), bash: (a) => 'Ran ' + (a.command || 'a command'), read: (a) => 'Opened ' + base(a.path), write: (a) => 'Wrote ' + base(a.path), edit: (a) => 'Edited ' + base(a.path), read_pasted: () => 'Read your pasted text', remember: (a) => 'Remembered: ' + a.text, forget: (a) => 'Forgot: ' + a.text, web_search: (a) => 'Searched the web' + (a.query ? ' for ' + a.query : '') };
const base = (p) => String(p || 'a file').split(/[\\/]/).pop();
function toolBox(m) {
  if (LABEL[m.name] && m.state === 'run') {
    const p = progress(m.text), f = el('div.form', { role: 'status', style: `aspect-ratio:${m.ratio || RATIO[m.args.aspect] || '1'}` });
    if (m.from) f.append(el('img', { src: little(m.from), alt: '', onload: (e) => { m.ratio = `${e.target.naturalWidth}/${e.target.naturalHeight}`; f.style.aspectRatio = m.ratio; } }));
    f.append(el('div', {}, el('div.row', {}, el('span', {}, p.wait || LABEL[m.name]), el('span', { 'data-since': m.started }, (p.pct === null ? '' : p.pct + '% · ') + clock(Date.now() - m.started))), el(p.pct === null ? 'div.bar.any' : 'div.bar', {}, el('i', { style: p.pct === null ? '' : `width:${p.pct}%` }))));
    return f;
  }
  const made = (m.files || []).filter((f) => !isSound(f)), pics = made.filter((f) => !S.gone.has(f));
  if (LABEL[m.name] && made.length && !pics.length) return el('div.note', {}, made.length > 1 ? 'Pictures deleted' : isVideo(made[0]) ? 'Video deleted' : 'Picture deleted');
  if ((LABEL[m.name] || /^(pc|mac)_get$/.test(m.name)) && pics.length) {
    const box = el('div', {}), fresh = S.fresh.delete(m.id), xs = pics.map((file) => ({ file, tool: m, before: !isVideo(file) && m.name !== 'generate_image' && !S.gone.has(m.from) ? m.from : null }));
    const grid = el(pics.length > 1 ? 'div.shots.many' : 'div.shots', {}, ...xs.map((x) => isVideo(x.file) ? el('div.shot.one', {}, el('video', { src: media(x.file) + '#t=0.1', controls: true, playsInline: true, preload: 'metadata' }))
      : el(pics.length > 1 ? 'button.shot' : 'button.shot.one', { 'aria-label': 'Show the picture larger', onclick: () => show(x.file) }, el(fresh ? 'img.dev' : 'img', { src: little(x.file), decoding: 'async', alt: m.args.instruction || m.args.prompt || 'Picture', onerror: (e) => e.target.replaceWith(el('span', { style: 'display:block;padding:20px' }, 'This picture was moved or deleted.')) }))));
    grid.style.width = pics.length > 1 ? '' : 'auto';
    box.append(grid); if (xs.length === 1) box.append(el('div.acts', {}, ...actions(xs[0])));
    return box;
  }
  const name = (TOOLS[m.name] || (() => 'Used ' + m.name.replace(/_/g, ' ')))(m.args), no = m.state === 'error' && /block|denied|declined/i.test(m.text.slice(0, 300)), label = no ? 'Didn’t run: ' + (m.args.command || m.args.path || m.name) : LABEL[m.name] && m.state === 'error' ? 'That didn’t work' : m.state === 'run' && /^(bash|pc_run|mac_run)$/.test(m.name) ? 'Running ' + m.args.command : name;
  const d = el('details', { open: LABEL[m.name] ? m.state === 'error' : !pref('foldSteps') }, el('summary', {}, label.split('\n')[0] + (m.state === 'run' ? '…' : m.state === 'error' && !no && !LABEL[m.name] ? ' (didn’t work)' : '')));
  const more = [m.name === 'bash' && m.args.command?.includes('\n') ? m.args.command : '', m.text].filter(Boolean).join('\n\n');
  d.append(el('div', {}, more || 'Nothing to show')); return d;
}
function askBox(m) {
  const b = el('div.askbox', {}, el('b', {}, m.title || 'Vanta is asking')), done = (reply, label) => api('answer', { chat: S.chat, id: m.id, label, ...reply }).catch((e) => toast(e.message));
  if (m.message) b.append(el('p', {}, m.message));
  if (m.answer) { b.append(el('p', {}, m.answer)); return b; }
  const row = el('div.btns');
  if (m.method === 'confirm') row.append(el('button.main', { onclick: () => done({ confirmed: true }, 'You said yes') }, 'Yes'), el('button.q', { onclick: () => done({ confirmed: false }, 'You said no') }, 'No'));
  else if (m.method === 'select') row.append(...m.options.map((o, i) => el(i ? 'button.q' : 'button.main', { onclick: () => done({ value: o }, 'You picked: ' + o) }, o)));
  else { const t = el('textarea', { rows: m.method === 'editor' ? 6 : 1, placeholder: m.hint, value: m.prefill, 'aria-label': m.title }); b.append(t); row.append(el('button.main', { onclick: () => done({ value: t.value }, 'Sent') }, 'Send')); }
  if (m.method !== 'confirm' && !(m.options?.join() === 'Yes,No')) row.append(el('button.q', { onclick: () => done({ cancelled: true }, 'Cancelled') }, 'Cancel'));
  b.append(row); return b;
}
function draw(m, box) {
  if (m.who === 'me') {
    box.className = 'me'; box.replaceChildren(...(m.photos || []).map((p) => S.gone.has(p) ? el('span.note', {}, isVideo(p) ? 'Video deleted' : 'Photo deleted') : el('button.thumb' + (isVideo(p) ? '.clip' : ''), { 'aria-label': isVideo(p) ? 'Play your video' : 'Show your photo larger', onclick: () => show(p) }, peek(p, 'Your photo'))), ...(m.pastes || []).map((p) => el('button.paper', { onclick: () => paper(p) }, p.title || 'Pasted text', el('small', {}, sizeOf(p)))), ...(m.text ? [el('div.say', {}, m.text)] : []), ...(m.loose ? [el('span.note', {}, m.loose === 1 ? '1 photo' : m.loose + ' photos')] : []), ...(m.loose ? [] : [el('div.acts.mine', {}, tap('edit', 'Edit', () => change(m)), m.text ? tap('keep', 'Save prompt', () => prompts({ text: m.text })) : null)]));
  } else if (m.who === 'pi') {
    box.className = 'pi';
    let think = box.querySelector('details'), md = box.querySelector('.md');
    if (m.thinking && !think) { think = el('details', { open: !pref('foldSteps') }, el('summary', {}, ''), el('div', {})); box.prepend(think); }
    if (think) { think.firstChild.textContent = m.live && !m.text ? 'Thinking…' : 'Thought it through'; think.lastChild.textContent = m.thinking; }
    if (m.text && !md) { md = el('div.md'); box.append(md); }
    if (md) paint(md, m.text, m.live);
    box.querySelector('.err,.note')?.remove();
    if (m.error) box.append(el('div.err', {}, FULL.test(m.error) ? 'This chat is too long for this model. Sum it up, pick a model that remembers more, or start a new chat.' : /fetch failed|ECONN|connect|timed? ?out|ENOTFOUND/i.test(m.error) ? 'Can’t reach your PC. Check that it’s on, the chat server is open and Tailscale is connected.' : m.error));
    if (m.stopped) box.append(el('div.note', {}, 'Stopped'));
    box.querySelector('.acts')?.remove();
    if (!m.live && (m.text || m.error || m.stopped)) box.append(el('div.acts.end', {}, m.text ? tap('copy', 'Copy', () => copy(m.text)) : null, tap('again', 'Try again', () => redo(m)), m.text && window.speechSynthesis ? tap('read', 'Read aloud', (e) => read(m.text, e.currentTarget)) : null, m.error && FULL.test(m.error) ? el('button.q', { onclick: () => sum() }, 'Sum up') : null, ...cost(m.stats)));
  } else if (m.who === 'tool') box.replaceChildren(toolBox(m)), box.style.width = '100%';
  else if (m.who === 'ask') box.replaceChildren(m.answer ? askBox(m) : el('div.note', {}, 'Waiting for your answer below')), box.style.width = '100%';
  else { box.className = 'note'; box.textContent = m.text; }
}
const FULL = /exceeds the available context|exceed_context/i;
const nodes = new Map(), dirty = new Set(); let frame = 0;
const near = () => { const s = $('scroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 140; };
let stick = true, glide = 0, holding = false; // holding: a finger is on the chat, so it stays put
function down(smooth) { const s = $('scroll'); stick = true; if (smooth && !still.matches) { glide = Date.now() + 600; s.scrollTo({ top: s.scrollHeight, behavior: 'smooth' }); } else s.scrollTop = s.scrollHeight; }
function mark(m) { dirty.add(m.id); frame ||= requestAnimationFrame(flush); }
function flush() {
  frame = 0;
  for (const id of dirty) {
    const m = S.items.find((x) => x.id === id); if (!m) continue;
    let b = nodes.get(m.id);
    if (!b) { b = el('div.in'); nodes.set(m.id, b); const next = S.items[S.items.indexOf(m) + 1]; $('list').insertBefore(b, nodes.get(next?.id) || $('wait')); }
    draw(m, b);
  }
  dirty.clear(); waiting(); if (stick && !holding) down(Date.now() < glide);
}
/** The quiet line that says it's working, when nothing else on screen shows that. */
/** The question the engine is waiting on sits right above the message box, so there's no scrolling up to answer it. */
function asking() {
  const m = S.items.find((x) => x.who === 'ask' && !x.answer), bar = $('askbar');
  if (!m) { bar.hidden = true; bar.replaceChildren(); bar.dataset.id = ''; return; }
  if (bar.dataset.id === String(m.id)) return;
  const b = askBox(m), head = b.querySelector('b'), [q, ...rest] = head.textContent.split('\n\n');
  head.textContent = q; if (rest.length) head.after(el('pre', { tabIndex: 0 }, rest.join('\n\n')));
  bar.dataset.id = m.id; bar.replaceChildren(b); bar.hidden = false; if (stick && !holding) requestAnimationFrame(() => down());
}
function waiting() {
  asking();
  const last = S.items[S.items.length - 1], shows = last && (last.who === 'ask' && !last.answer || last.who === 'tool' && last.state === 'run' && LABEL[last.name] || last.who === 'pi' && last.live && last.text);
  let w = $('wait');
  if (!S.busy || shows) { w?.remove(); return; }
  const text = S.status || (S.pi === false ? 'Starting the engine' : S.pc === 'loading' ? 'Loading the model on your PC' : S.pc === 'off' || S.pc === 'nochat' ? 'Waiting for your PC' : last?.who === 'pi' && last.live ? 'Thinking' : 'Working on it');
  if (!w) { w = el('div.wait.fade', { id: 'wait', role: 'status' }, el('span', {}), el('div.bar.any', {}, el('i'))); $('list').append(w); }
  if (w.firstChild.textContent !== text) w.firstChild.textContent = text;
}
function redraw() {
  nodes.clear(); dirty.clear(); $('list').replaceChildren();
  for (const m of S.items) { const b = el('div'); nodes.set(m.id, b); draw(m, b); $('list').append(b); }
  waiting(); frame_state(); ideas(); down();
}
/** Follow-up questions under the last answer. Pressing one sends it. */
function ideas() {
  $('ideas')?.remove(); if (S.busy || !S.next.length || !pref('followUps') || !S.items.length) return;
  $('list').append(el('div.in', { id: 'ideas' }, ...S.next.map((t) => el('button.r', { onclick: () => submit(t, []) }, t)))); if (stick) down(true);
}
/** Messages waiting for the answer to finish. */
function queue() {
  const box = $('queue'); box.hidden = !S.queue.length;
  const go = (d) => api('queue', { chat: S.chat, ...d }).catch((e) => toast(e.message));
  box.replaceChildren(...S.queue.map((q, i) => el('div', {}, el('small', {}, i ? 'Then' : 'Next'), el('span', {}, q.text.replace(/\s+/g, ' ') || (q.photos.length ? (q.photos.every(isVideo) ? 'Video' : 'Photo') : 'Pasted text')), S.busy ? null : el('button.q', { onclick: () => go({ send: q.id }) }, 'Send'), el('button.q', { onclick: () => go({ remove: q.id }) }, 'Remove'))));
}
const sizeOf = (p) => p.size ? `${p.size.toLocaleString()} characters` : 'Press to read it';
async function paper(p) {
  let t; try { t = (await api('paste?name=' + p.name)).text; } catch (e) { return toast(e.message); }
  const v = $('view'), back = el('button.q', { onclick: hide, style: 'margin-left:auto' }, 'Back to chat');
  v.className = ''; v.replaceChildren(el('div.head', {}, el('button.q', { onclick: () => copy(t) }, 'Copy'), back), el('pre.paper', { tabIndex: 0 }, t)); v.hidden = false; back.focus({ preventScroll: true });
}
function frame_state() {
  document.body.classList.toggle('empty', !S.items.length && !S.busy);
  const wrote = !!$('text').value.trim() || S.photos.length || S.pastes.length;
  $('send').hidden = S.busy && !(pref('queue') && S.chat && wrote); $('stop').hidden = !S.busy; $('send').setAttribute('aria-label', S.busy ? 'Send after this answer' : 'Send');
  $('title').textContent = S.items.length ? S.chats.find((c) => c.id === S.chat)?.title || S.items.find((m) => m.who === 'me')?.text || '' : '';
  $('text').placeholder = S.photos.some(isVideo) ? 'What should I do with it?' : S.photos.length ? 'What should change?' : S.pastes.some((p) => p.title) ? 'What should I do with it?' : shotsOf(S.items).length ? 'Ask for a change' : 'Message';
  $('send').disabled = !wrote; queue();
  $('place').firstElementChild.textContent = small.matches ? NAME[S.place].slice(5) : NAME[S.place]; asleep();
  $('model').querySelector('span').textContent = modelNow() ? short(modelNow())[1] : 'No models'; $('level').hidden = !levelNow(); $('level').firstElementChild.textContent = LEVEL[levelNow()] || ''; pill(); gauges();
  const f = !S.chat && folderOf(S.folder); $('infold').hidden = !f; if (f) $('infold').firstElementChild.textContent = `New chat in ${f.name}`;
  $('pioff').hidden = S.pi !== false || S.busy; $('back').hidden = !S.back; $('talk').classList.toggle('busy', S.busy); room();
}
/** How hard the picked model thinks, or nothing if it can't be changed. */
function levelNow() { const m = modelNow(); if (!m || m.levels.length < 2) return null; const l = m.levels.includes(own().thinking) ? own().thinking : S.settings.models[m.id]?.thinking || S.level; return m.levels.includes(l) ? l : null; }
function think(l) { if (l && own().thinking) { setOwn({ ...own(), thinking: l }); return frame_state(); } const m = modelNow(), v = structuredClone(S.settings.models[m.id] || {}); if (l) v.thinking = l; else delete v.thinking; S.settings.models[m.id] = v; save({ id: m.id, values: v }); frame_state(); }
/** The room meter: how much of what the model can remember this chat uses, as the model server counted it. */
function room() {
  const max = modelNow()?.context, n = S.tokens, on = !!(max && n && S.items.length), part = on ? Math.min(n / max, 1) : 0, pct = Math.round(part * 100), b = $('room');
  b.hidden = !on; b.classList.toggle('full', part >= .7); if (!on) { $('nearly').hidden = true; return; }
  b.querySelector('.on').style.strokeDashoffset = 100 - pct; b.querySelector('span').textContent = pct + '%'; b.setAttribute('aria-label', `This chat is ${pct}% full`);
  $('nearly').hidden = part < .7 || S.busy || !!S.back; $('nearly').firstElementChild.textContent = part >= 1 ? 'This chat is full.' : `This chat is ${pct}% full.`;
}

const NAME = { mac: 'This Mac', pc: 'This PC' };
/** Says so when the computer picked for this chat can't be reached. */
function asleep() {
  const off = S.places[S.place]?.saved && S.awake[S.place] === false, n = $('asleep');
  n.hidden = !off; n.textContent = S.place === 'mac' ? 'Your Mac is asleep or off. Wake it to use its files.' : 'File access is off on your PC.';
}

// ---------------------------------------------------------------- sending
function size() { const t = $('text'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }
function begin(text, photos) { hide(); page('talk'); $('text').value = text; S.photos = photos ? [...photos] : S.photos; tray(); size(); frame_state(); $('text').focus(); }
/** A small picture of an added photo, or the first moment of an added video. */
const peek = (p, alt) => isVideo(p) ? el('video', { src: media(p) + '#t=0.1', muted: true, preload: 'metadata', playsInline: true, 'aria-label': 'Your video' }) : el('img', { src: little(p), alt, decoding: 'async' });
function tray() {
  $('photos').hidden = !S.photos.length && !S.pastes.length && !S.adding.length;
  $('photos').replaceChildren(...S.pastes.map((p) => el('div.in', {}, el('button.paper', { onclick: () => paper(p) }, p.title || 'Pasted text', el('small', {}, sizeOf(p))), el('button.q', { onclick: () => { S.pastes = S.pastes.filter((x) => x !== p); tray(); frame_state(); } }, 'Remove'))), ...S.photos.map((p) => el('div.in', {}, peek(p, 'Photo to send'), el('button.q', { onclick: () => { S.photos = S.photos.filter((x) => x !== p); tray(); frame_state(); } }, 'Remove'))), ...S.adding.map((a) => el('div.in', {}, a.line, el('button.q', { onclick: () => a.stop() }, 'Cancel'))));
}
/** Edit one of your messages. It and everything after it are replaced when it's sent. */
function change(m) {
  if (S.busy) return toast('Wait until it’s done, or press Stop.');
  const later = S.items.slice(S.items.indexOf(m) + 1).filter((x) => x.who === 'me').length;
  S.back = m.id; $('back').firstElementChild.textContent = later ? `Editing. Sending replaces this message and the ${later === 1 ? 'one' : later} after it.` : 'Editing. Sending replaces this message and its answer.';
  S.pastes = [...(m.pastes || [])]; begin(m.text, m.photos || []);
}
function unchange() { S.back = null; S.photos = []; S.pastes = []; $('text').value = ''; tray(); size(); frame_state(); }
/** Asks the same thing again, in place of this answer. */
let sure = null;
function redo(m) {
  if (S.busy) return toast('Wait until it’s done, or press Stop.');
  const i = S.items.indexOf(m), me = S.items.slice(0, i).findLast((x) => x.who === 'me'); if (!me) return;
  if (me.loose) return toast('That one has an older photo in it. Send it again from the message box.');
  const later = S.items.slice(i + 1).filter((x) => x.who === 'me').length;
  if (later && sure !== m.id) { sure = m.id; setTimeout(() => { sure = null; }, 5000); return toast(`This replaces the ${later === 1 ? 'message' : later + ' messages'} after it too. Press Try again once more to do it.`); }
  sure = null; submit(me.text, me.photos || [], me.id, me.pastes);
}
// ---------------------------------------------------------------- voice: it listens through the PC and talks with this device's own voice
let reading = null, listening = null, speakNext = null;
const readIs = (b, on) => { b.replaceChildren(icon(on ? 'quiet' : 'read')); b.title = on ? 'Stop reading' : 'Read aloud'; b.setAttribute('aria-label', b.title); };
function hush() { if (reading) readIs(reading, false); reading = null; window.speechSynthesis?.cancel(); }
function read(text, button) {
  const again = button && button === reading; hush(); if (again) return;
  // Said a sentence or two at a time, because long pieces get cut off on iPhone.
  const plain = text.replace(/```[\s\S]*?(```|$)/g, ' (code) ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, ' (link) ').replace(/[*_#>`|]+/g, ' ');
  const parts = (plain.match(/[^.!?\n]+[.!?]*\s*/g) || []).map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s)); if (!parts.length) return;
  if (button) { reading = button; readIs(button, true); }
  parts.forEach((p, i) => { const u = new SpeechSynthesisUtterance(p); if (i === parts.length - 1) u.onend = () => { if (reading === button) hush(); }; speechSynthesis.speak(u); });
}
/** A recording as a small WAV file, the one kind the PC's listener takes. */
async function asWav(blob) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)(), heard = await ctx.decodeAudioData(await blob.arrayBuffer()); ctx.close();
  const off = new OfflineAudioContext(1, Math.ceil(heard.duration * 16000), 16000), src = off.createBufferSource(); src.buffer = heard; src.connect(off.destination); src.start();
  const pcm = (await off.startRendering()).getChannelData(0), out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const word = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  word(0, 'RIFF'); out.setUint32(4, 36 + pcm.length * 2, true); word(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, 16000, true); out.setUint32(28, 32000, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); word(36, 'data'); out.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  return new Blob([out], { type: 'audio/wav' });
}
const micIs = (state) => { const b = $('mic'); b.dataset.state = state; b.disabled = state === 'busy'; b.setAttribute('aria-label', state === 'on' ? 'Stop talking' : 'Talk'); b.setAttribute('aria-pressed', String(state === 'on')); };
/** Press to talk, press again to stop. With an empty box the words are sent and the answer is read out. */
async function talk() {
  if (listening) return listening.stop();
  if (!S.voice) return toast('Voice isn’t set up on your PC yet.');
  hush(); window.speechSynthesis?.speak(new SpeechSynthesisUtterance('')); // iPhone only lets it talk later if it starts from a tap
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast('Vanta can’t use the microphone. Allow it in this device’s settings.'); }
  const chunks = [], rec = new MediaRecorder(stream), chat = S.chat, cap = setTimeout(() => rec.state === 'recording' && rec.stop(), 120000);
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.onstop = async () => {
    clearTimeout(cap); listening = null; stream.getTracks().forEach((t) => t.stop()); micIs('busy');
    try {
      const r = await fetch('/api/hear', { method: 'POST', body: await asWav(new Blob(chunks, { type: rec.mimeType })) }), j = await r.json(); if (!r.ok) throw new Error(j.error || 'It couldn’t make out the recording.');
      if (!j.text) return toast('I didn’t hear anything.');
      if (S.chat !== chat) return;
      const t = $('text'), empty = !t.value.trim() && !S.photos.length && !S.pastes.length && !S.back;
      t.value = t.value.trim() ? t.value.replace(/\s*$/, ' ') + j.text : j.text; size(); frame_state();
      if (empty && !S.busy && !j.text.startsWith('/')) { speakNext = true; await send(); }
    } catch (e) { toast(e.message); } finally { micIs(''); }
  };
  rec.start(); listening = rec; micIs('on');
}
const copy = (t) => navigator.clipboard.writeText(t).then(() => toast('Copied.')).catch(() => toast('It couldn’t be copied.'));
async function sum(keep) {
  if (!S.chat) return toast('There’s nothing to sum up yet.'); if (S.busy) return toast('Wait until it’s done, or press Stop.');
  try { await api('sum', { chat: S.chat, model: S.model, keep }); toast('Older messages are summed up. The meter updates with the next answer.'); } catch (e) { toast(e.message); }
}
async function reload() {
  toast('Reloading'); try { const r = await api('reload', { chat: S.chat }); toast(r.trouble ? 'Reloaded, but something didn’t load. See the note in the chat.' : 'Reloaded.'); } catch (e) { toast(e.message); }
}
/** Quits the engine, or quits and starts it again. Works when an answer is stuck. If another chat is working, it has to be pressed twice. */
let sureOf = '';
async function power(what) {
  const chat = S.chat, sure = sureOf === what; sureOf = ''; toast(what === 'start' ? 'Starting the engine' : what === 'quit' ? 'Quitting the engine' : 'Restarting the engine');
  try {
    const r = await api('pi', { do: what, chat, sure });
    if (r.others) { sureOf = what; setTimeout(() => { sureOf = ''; }, 8000); return toast(`${r.others === 1 ? 'Another chat is' : r.others + ' other chats are'} still working. ${what === 'quit' ? 'Quit' : 'Restart'} again to stop ${r.others === 1 ? 'it' : 'them'} too.`); }
    if (r.back?.length) giveBack(r.back);
    toast({ start: 'The engine is on.', restart: 'The engine restarted.', quit: 'The engine is off. Your next message starts it again.' }[what] + (r.back?.length ? ' Your message is back in the box.' : r.stopped ? ' The answer was stopped, and your chat is saved.' : ''));
  } catch (e) { toast(e.message); }
}
/** Messages that never went out come back to the message box. */
function giveBack(list) {
  const t = $('text'); t.value = [...list.map((q) => q.text), t.value].filter((x) => x.trim()).join('\n\n');
  S.photos = [...list.flatMap((q) => q.photos), ...S.photos]; S.pastes = [...list.flatMap((q) => q.pastes.map((p) => p.name ? p : { name: p, size: 0 })), ...S.pastes]; tray(); size(); frame_state();
}
/** pi's commands that make sense in an app. [name, what it does, what to do, what can follow it] */
const COMMANDS = [
  ['reload', 'Load changed tools, add-ons and models', reload],
  ['restart', 'Stop the engine and start it again', () => power('restart')],
  ['quit', 'Turn the engine off until your next message', () => power('quit')],
  ['thinking', 'How hard it thinks', (a) => {
    const m = modelNow(), l = m.levels.find((x) => x === a.toLowerCase() || LEVEL[x].toLowerCase() === a.toLowerCase());
    if (m.levels.length < 2) return toast(`${short(m)[1]} has no thinking levels.`); if (!a) return menu('level'); if (!l) return toast(`${short(m)[1]} has: ${m.levels.map((x) => LEVEL[x]).join(', ')}.`);
    think(l); toast(`Thinking is on ${LEVEL[l]} for ${short(m)[1]}.`);
  }, 'high, medium, low'],
  ['model', 'Pick a model', (a) => { const m = a && S.models.find((x) => (short(x)[1] + ' ' + x.id).toLowerCase().includes(a.toLowerCase())); if (!m) return menu('model'); S.model = m.id; save({ model: m.id }); frame_state(); }, 'name'],
  ['compact', 'Sum up older messages to make room', (a) => sum(a), 'what to keep'],
  ['session', 'How long this chat is', async () => { if (!S.chat) return toast('This chat is empty.'); try { const a = await api('about?id=' + encodeURIComponent(S.chat)), max = modelNow().context; toast(`${a.mine} from you, ${a.answers} answers, ${a.tools} tools used.${a.tokens ? `\nUses ${a.tokens.toLocaleString()} of ${max.toLocaleString()} tokens (${Math.round(100 * a.tokens / max)}%).` : ''}`); } catch (e) { toast(e.message); } }],
  ['copy', 'Copy the last answer', () => { const m = S.items.findLast((x) => x.who === 'pi' && x.text); m ? copy(m.text) : toast('There’s no answer to copy yet.'); }],
  ['clone', 'Copy this chat, to try something else', async () => { if (!S.chat) return toast('This chat is empty.'); try { const { id } = await api('copy', { chat: S.chat }); (S.settings.places ||= {})[id] = S.place; await open(id); toast('This is the copy. The first chat is still there.'); } catch (e) { toast(e.message); } }],
  ['fork', 'Go back to your last message and change it', () => { const m = S.items.findLast((x) => x.who === 'me' && !x.loose); m ? change(m) : toast('This chat is empty.'); }],
  ['name', 'Name this chat', async (a) => { if (!S.chat) return toast('Send a message first.'); if (!a) { $('text').value = '/name '; size(); return $('text').focus(); } try { await api('rename', { id: S.chat, name: a }); toast('Named.'); } catch (e) { toast(e.message); } }, 'new name'],
  ['export', 'Save this chat as a page', () => { if (!S.chat) return toast('This chat is empty.'); const a = el('a', { href: '/export?id=' + encodeURIComponent(S.chat), download: '' }); document.body.append(a); a.click(); a.remove(); }],
  ['new', 'Start a new chat', () => fresh()],
  ['resume', 'Find an older chat', () => { document.body.classList.remove('shut'); $('find').focus(); }],
  ['prompts', 'Your saved prompts', () => prompts()],
  ['memory', 'What it remembers about you', () => memory()],
  ['remember', 'Save something about you', async (a) => { if (!a) { $('text').value = '/remember '; size(); return $('text').focus(); } try { await api('memory', { text: a }); toast('Remembered.'); } catch (e) { toast(e.message); } }, 'what to remember'],
  ['folder', 'Make a new folder', () => folder()],
  ['chat', 'Settings for just this chat', () => ownSheet()],
  ['settings', 'Open Settings', () => $('toSet').click()],
];
const TERMINAL = new Set('tree scoped-models import share bug changelog hotkeys trust login logout help clear mcp'.split(' '));
/** Runs a / command. False means it's a normal message. A space in front of the / always sends it as one. */
function command(text) {
  const r = /^\/([\w:-]+)(?:\s+([\s\S]*))?$/.exec(text); if (!r) return false;
  const c = COMMANDS.find(([n]) => n === (r[1] === 'exit' ? 'quit' : r[1]));
  if (c) { $('text').value = ''; size(); menu(null); frame_state(); c[2]((r[2] || '').trim()); return true; }
  const p = saved().find((x) => x.name === r[1]); if (p) { usePrompt(p, r[2]); return true; }
  if (S.more.some((x) => x.name === r[1])) return false;
  toast(TERMINAL.has(r[1]) ? `/${r[1]} only works in a terminal.` : `There’s no /${r[1]} command. To send it as a message, put a space in front.`); return true;
}
const TOP = new Set(['model', 'state', 'more']);
/** Keeps a menu inside the screen, also when the phone's keyboard is up. */
function fit(m) {
  const view = window.visualViewport, tall = view ? view.height + view.offsetTop : innerHeight, top = view?.offsetTop || 0; m.style.maxHeight = ''; m.style.top = m.style.bottom = '';
  // The ones in the top bar open right under their button.
  if (TOP.has(m.dataset.kind)) {
    const at = $(m.dataset.kind).getBoundingClientRect(), left = m.dataset.kind === 'model';
    return void Object.assign(m.style, { position: 'fixed', top: at.bottom + 8 + 'px', bottom: 'auto', left: left ? Math.max(at.left, 12) + 'px' : 'auto', right: left ? 'auto' : Math.max(innerWidth - at.right, 12) + 'px', maxHeight: Math.max(tall - at.bottom - 28, 120) + 'px' });
  }
  m.style.position = '';
  const b = $('box').getBoundingClientRect(), under = tall - b.bottom - 20, over = b.top - top - 20, down = document.body.classList.contains('empty') && under > 220;
  m.style.top = down ? 'calc(100% + 8px)' : 'auto'; m.style.bottom = down ? 'auto' : 'calc(100% + 8px)'; m.style.maxHeight = Math.min(430, Math.max(down ? under : over, 120)) + 'px';
}
const saved = () => S.settings.prompts || [];
/** Puts a saved prompt in the message box, with the first [blank] picked out so it can be typed over. */
function usePrompt(p, extra) {
  const t = $('text'), v = p.text + (extra ? '\n\n' + extra.trim() : ''); menu(null); hide(); page('talk'); t.value = v; size(); frame_state(); t.focus();
  const b = /\[[^\]\n]+\]/.exec(v); if (b) t.setSelectionRange(b.index, b.index + b[0].length); else t.setSelectionRange(v.length, v.length);
}
/** Finishes the line without sending it. A saved prompt puts its own words in the box. */
function complete(c) {
  const t = $('text'); if (saved().some((p) => p.name === c.name)) return command('/' + c.name);
  t.value = '/' + c.name + (S.more.includes(c) || c.more ? ' ' : ''); size(); menu(null); frame_state(); t.focus(); t.setSelectionRange(t.value.length, t.value.length);
}
/** The list that opens when a message starts with /. */
let pick = 0;
function slash(keep) {
  const t = /^\/([\w:-]*)$/.exec($('text').value), m = $('menu'); if (!keep) pick = 0;
  const all = t ? [...saved().map((p) => ({ name: p.name, note: p.text.replace(/\s+/g, ' ').slice(0, 60) })), ...COMMANDS.map(([n, note, , more]) => ({ name: n, note, more })), ...S.more].filter((c) => c.name.startsWith(t[1])) : [];
  if (!all.length) { if (m.dataset.kind === 'slash') menu(null); return; }
  pick = (pick + all.length) % all.length;
  m.replaceChildren(...all.map((c, i) => el('button.r', { 'aria-current': String(i === pick), onclick: () => complete(c) }, el('span', {}, '/' + c.name), el('small', {}, c.note))));
  Object.assign(m.style, { left: '0', right: 'auto' }); m.dataset.kind = 'slash'; m.hidden = false; fit(m); m.children[pick].scrollIntoView({ block: 'nearest' });
}
let sending = false;
async function submit(text, photos, back, pastes = []) {
  if (S.busy || sending || (!text.trim() && !photos.length && !pastes.length)) return;
  if (!photos.every(isVideo) && !modelNow()?.images) toast(`${short(modelNow())[1]} can’t see photos, but it can still edit them.`);
  sending = true; hide(); menu(null);
  const from = S.chat; if (from) (S.settings.places ||= {})[from] = S.place;
  try {
    S.busy = true; stick = true; frame_state(); waiting();
    const { id } = await api('send', { chat: from, model: S.model, text, photos, pastes: pastes.map((p) => p.name), place: S.place, back, folder: from ? undefined : S.folder, own: from ? undefined : S.own });
    (S.settings.places ||= {})[id] = S.place; if (S.chat === from && from !== id) { await open(id); history(id); }
    return true;
  } catch (e) { if (S.chat === from) { S.busy = false; frame_state(); waiting(); } toast(e.message); return false; } finally { sending = false; }
}
async function send() {
  const text = $('text').value, photos = S.photos, pastes = S.pastes;
  if (S.adding.length) return toast('Still adding the video. Send it when it shows up.');
  if (sending || (!text.trim() && !photos.length && !pastes.length)) return;
  if (!photos.length && !pastes.length && !S.back && command(text)) return;
  if (S.busy && (!pref('queue') || !S.chat)) return;
  const back = S.back, chat = S.chat; S.back = null;
  $('text').value = ''; S.photos = []; S.pastes = []; tray(); size();
  let went; if (S.busy) { try { went = await api('send', { chat, model: S.model, text, photos, pastes: pastes.map((p) => p.name) }); } catch (e) { toast(e.message); } } else went = await submit(text, photos, back, pastes);
  if (!went) { $('text').value = text; S.photos = photos; S.pastes = pastes; S.back = back; tray(); size(); }
  frame_state();
}
/** Sends a video to the PC, showing how far it is. It's only added to the chat you were in when you picked it. */
function addVideo(f) {
  const kind = { 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm' }[f.type], name = isVideo(f.name) ? f.name : kind ? (f.name || 'video').replace(/\.[^.]*$/, '') + kind : null;
  if (!name) return toast('Use an MP4, MOV or WebM video.');
  if (f.size > 2 * 1024 ** 3) return toast('That video is too big. The most is 2 GB.');
  return new Promise((done) => {
    const x = new XMLHttpRequest(), a = { line: el('span', { role: 'status' }, 'Adding video…'), stop: () => x.abort() }, chat = S.chat;
    const end = (why) => { S.adding = S.adding.filter((o) => o !== a); if (why) toast(why); tray(); frame_state(); done(); };
    x.upload.onprogress = (e) => { if (e.lengthComputable) a.line.textContent = `Adding video… ${Math.floor(100 * e.loaded / e.total)}%`; };
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} if (x.status === 200 && j.path) { if (S.chat === chat) S.photos.push(j.path); end(); } else end(j.error || 'Couldn’t add the video.'); };
    x.onerror = () => end('Couldn’t add the video. Check the connection and try again.'); x.onabort = () => end();
    x.open('POST', '/api/video'); x.setRequestHeader('X-Name', encodeURIComponent(name)); S.adding.push(a); tray(); x.send(f);
  });
}
/** A text file (Markdown, notes, code, CSV…) goes in like a long paste, under its own name. */
async function addText(f) {
  const no = () => toast(`Can’t read ${f.name}. Photos, videos and text files work.`);
  if (f.size > 8e6) return toast(`${f.name} is too big. The most is 2 million characters.`);
  try {
    const bytes = new Uint8Array(await f.arrayBuffer()), wide = bytes[0] === 255 && bytes[1] === 254; // Windows sometimes saves two bytes a letter
    let text; try { text = new TextDecoder(wide ? 'utf-16le' : 'utf-8', { fatal: true }).decode(bytes); } catch { return no(); }
    if (text.includes('\0') || text.startsWith('%PDF')) return no(); // PDFs, Word files, zips and the like
    const chat = S.chat, p = await api('paste', { text, title: f.name });
    if (S.chat === chat) { S.pastes.push(p); tray(); frame_state(); }
  } catch (e) { toast(e.message); }
}
async function addFiles(files) {
  page('talk'); hide();
  for (const f of files) {
    if (/^video\//.test(f.type) || isVideo(f.name)) { await addVideo(f); continue; }
    if (!/^image\//.test(f.type) && !/\.(heic|heif)$/i.test(f.name)) { await addText(f); continue; }
    try {
      const r = await fetch('/api/photo', { method: 'POST', headers: { 'X-Name': encodeURIComponent(f.name || 'photo.png') }, body: f }), j = await r.json();
      if (!r.ok) throw new Error(j.error);
      S.photos.push(j.path); tray(); frame_state();
    } catch (e) { toast(e.message); }
  }
  $('text').focus();
}

// ---------------------------------------------------------------- moving around
function page(p) { for (const x of ['talk', 'lib', 'opt', 'ext']) $(x).hidden = x !== p; $('toLib').setAttribute('aria-current', p === 'lib'); $('toSet').setAttribute('aria-current', p === 'opt'); $('toChat').setAttribute('aria-current', p === 'talk'); for (const x of ['toQueue', 'toPrompts']) $(x).setAttribute('aria-current', 'false'); if (small.matches) document.body.classList.add('shut'); side(); }
const history = (id) => window.history.replaceState(null, '', id ? '#' + id : '/');
let asked = 0;
async function open(id, then) {
  const n = ++asked;
  try {
    const c = await api('chat?id=' + encodeURIComponent(id));
    if (n !== asked) return;
    if (S.chat !== id) { S.photos = []; S.pastes = []; if (S.back) $('text').value = ''; S.back = null; tray(); }
    Object.assign(S, { gone: new Set(c.gone), chat: c.id, items: c.items, busy: c.busy, status: c.status, tokens: c.tokens, next: c.next, queue: c.queue, speed: c.speed || null, own: null, place: S.settings.places?.[c.id] || S.host }); api('awake').then((r) => { S.awake = r.awake; asleep(); }).catch(() => {});
    if (S.models.some((m) => m.id === c.model)) S.model = c.model;
    hide(); page('talk'); redraw(); history(id); then?.();
  } catch (e) { toast(e.message); }
}
const folderOf = (id) => S.settings.folders?.find((f) => f.id === id);
function fresh(into) { asked++; if (S.back) $('text').value = ''; const f = typeof into === 'string' ? folderOf(into) : null; Object.assign(S, { folder: f?.id || null, back: null, tokens: null, chat: null, items: [], busy: false, status: null, photos: [], pastes: [], queue: [], next: [], speed: null, own: null, place: S.settings.place || S.host }); if (S.settings.model) S.model = S.settings.model; if (f?.model && S.models.some((m) => m.id === f.model)) S.model = f.model; hide(); page('talk'); tray(); redraw(); history(null); if (!touch.matches) $('text').focus(); }
/** One chat in the list, with its Rename and Delete menu. */
function row(c) {
  if (marked) return el('div.row', { 'data-id': c.id }, el('button.r.q.pickable', { 'aria-pressed': String(marked.has(c.id)), title: c.title, onclick: () => { if (!marked.delete(c.id)) marked.add(c.id); side(); $('chats').querySelector(`[data-id="${c.id}"] button`)?.focus({ preventScroll: true }); } }, el('b.tick'), el('span', {}, c.title), c.busy ? el('i', { 'aria-label': 'Working' }) : null));
  const on = String(c.id === S.chat && !$('talk').hidden), b = el('div.row', { 'data-id': c.id });
  const more = el('button.q.more', { 'aria-label': 'Options for ' + c.title, 'aria-expanded': 'false', onclick: () => act(b.querySelector('.act') ? null : 'menu') }, '•••');
  const act = (what) => {
    document.querySelectorAll('.act').forEach((a) => a.remove()); more.setAttribute('aria-expanded', String(!!what)); S.holding = !!what;
    if (!what) return side();
    const box = el('div.act.in'), no = (t) => el('button.r', { onclick: () => { act(null); $('chats').querySelector(`[data-id="${c.id}"] .more`)?.focus(); } }, t);
    if (what === 'menu') box.append(el('button.r', { onclick: name }, 'Rename'), el('button.r', { onclick: () => act('move') }, 'Move to folder'), el('button.r', { onclick: () => act('sure') }, 'Delete'));
    else if (what === 'move') {
      const now = S.settings.inFolder?.[c.id], go = (f) => { S.holding = false; move(c.id, f); };
      box.append(...(S.settings.folders || []).filter((f) => f.id !== now).map((f) => el('button.r', { onclick: () => go(f.id) }, f.name)), now ? el('button.r', { onclick: () => go(null) }, 'Take out of folder') : '', el('button.r.q', { onclick: () => { S.holding = false; side(); folder(null, c.id); } }, 'New folder'), no('Cancel'));
    } else box.append(el('p', {}, 'Delete this chat? A copy stays in Vanta’s “deleted” folder on your PC.'), el('button.r', { onclick: gone }, 'Delete chat'), no('Cancel'));
    b.append(box); box.scrollIntoView({ block: 'nearest' }); box.querySelector('button').focus();
  };
  const gone = () => { S.holding = false; api('delete', { id: c.id }).then(() => toast('Chat deleted.')).catch((e) => { toast(e.message); side(); }); };
  const name = () => {
    const i = el('input.field', { value: c.title, maxLength: 80, 'aria-label': 'New name' }); let done = false;
    const end = (save) => { if (done) return; done = true; S.holding = false; const v = i.value.trim(); if (save && v && v !== c.title) { c.title = v; api('rename', { id: c.id, name: v }).catch((e) => { toast(e.message); chats(); }); } side(); };
    i.onkeydown = (e) => { if (e.key === 'Enter') end(true); else if (e.key === 'Escape') { e.stopPropagation(); end(false); } }; i.onblur = () => end(true);
    S.holding = true; b.replaceChildren(i); i.focus(); i.select();
  };
  b.append(el('button.r.q', { 'aria-current': on, title: c.title, ondblclick: name, onclick: () => open(c.id) }, el('span', {}, c.title), c.busy ? el('i', { 'aria-label': 'Working' }) : null), more);
  return b;
}
const move = (chat, f) => api('move', { chat, folder: f }).then((r) => { S.settings = r.settings; if (f) shown.add(f); side(); toast(f ? `Moved to ${folderOf(f).name}.` : 'Taken out of the folder.'); }).catch((e) => { toast(e.message); side(); });
const shown = new Set(); try { for (const f of JSON.parse(localStorage.shown || '[]')) shown.add(f); } catch {}
/** One folder in the list. Its chats show under it when it's open. */
function foldRow(f, list) {
  const on = shown.has(f.id), b = el('div.row'), more = el('button.q.more', { 'aria-label': 'Options for ' + f.name, onclick: () => { const was = b.querySelector('.act'); document.querySelectorAll('.act').forEach((a) => a.remove()); S.holding = !was; if (was) return side(); const box = menuBox(); b.append(box); box.scrollIntoView({ block: 'nearest' }); box.querySelector('button').focus(); } }, '•••'); if (marked) more.hidden = true;
  const off = (go) => () => { S.holding = false; side(); go?.(); };
  const menuBox = () => el('div.act.in', {}, el('button.r', { onclick: off(() => fresh(f.id)) }, 'New chat here'), el('button.r', { onclick: off(() => folder(f)) }, 'Name, model and instructions'), el('button.r', { onclick: (e) => e.target.closest('.act').replaceChildren(el('p', {}, 'Delete this folder? Its chats stay in your list.'), el('button.r', { onclick: off(() => api('folder', { id: f.id, remove: true }).then((r) => { S.settings = r.settings; if (S.folder === f.id) S.folder = null; side(); frame_state(); toast('Folder deleted. Its chats are in your list.'); }).catch((x) => toast(x.message))) }, 'Delete folder'), el('button.r', { onclick: off() }, 'Cancel')) }, 'Delete'));
  b.append(el('button.r.q.dir', { 'aria-expanded': String(on), title: f.name, onclick: () => { if (on) shown.delete(f.id); else shown.add(f.id); localStorage.shown = JSON.stringify([...shown]); side(); } }, el('b'), el('span', {}, f.name), el('small', {}, list.length || '')), more);
  return [b, ...(on ? [el('div.within', {}, ...(list.length ? list.map(row) : [el('button.r.q.none', { onclick: () => fresh(f.id) }, 'New chat here')]))] : [])];
}
let marked = null; // the chats picked for deleting, or nothing when just looking
function choose(on) { marked = on ? new Set() : null; S.holding = false; side(); }
const shownChats = () => [...$('chats').querySelectorAll('.row[data-id]')].map((r) => r.dataset.id);
function marks() {
  const n = marked?.size || 0, bar = $('chatbar'); $('choose').textContent = marked ? 'Done' : 'Select'; $('choose').hidden = !marked && !S.chats.length;
  bar.hidden = !marked; $('rail').classList.toggle('choosing', !!marked); if (!marked) return bar.replaceChildren();
  const seen = shownChats(), every = !!n && n === seen.length, all = el('button.q', { onclick: () => { marked = new Set(every ? [] : seen); side(); } }, every ? 'None' : 'All');
  const del = el('button.main', { disabled: !n, onclick: () => {
    if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = `Yes, delete ${n}`; return; }
    del.disabled = true; dropMany([...marked]);
  } }, 'Delete');
  bar.replaceChildren(el('span', {}, `${n} selected`), all, del);
}
/** Puts what's in the message box in the overnight queue instead of sending it. */
async function addLater() {
  const text = $('text').value, photos = S.photos, pastes = S.pastes;
  if (S.adding.length) return toast('Still adding the video. Add it to the queue when it shows up.');
  try {
    const r = await api('later', { do: 'add', text, photos, pastes: pastes.map((p) => p.name), model: S.model, place: S.place, folder: S.chat ? undefined : S.folder });
    S.later = r.left; $('text').value = ''; S.photos = []; S.pastes = []; tray(); size(); frame_state(); toast(`Added to the queue. ${r.left === 1 ? 'It’s the only one.' : r.left + ' to go.'}`, { name: 'Show', go: night });
  } catch (e) { toast(e.message); }
}
const JOB = { waiting: 'Waiting its turn', making: 'Making it now', done: 'Done', failed: 'Didn’t work' };
async function night() {
  let jobs; try { jobs = (await api('later')).jobs; } catch (e) { return toast(e.message); }
  const tap = (name, what, about) => el('button.q', { 'aria-label': about ? name + ' ' + about : null, onclick: () => api('later', what).then((r) => { S.later = r.left; night(); }).catch((e) => toast(e.message)) }, name);
  const one = (j) => {
    const title = j.text.replace(/\s+/g, ' ').slice(0, 90) || (j.photos.some(isVideo) ? 'Video' : j.photos.length ? 'Photo' : 'Pasted text'), with_ = j.photos.length + j.pastes;
    return el('div.line2.job', {}, el('span', {}, el('span.bin1', {}, title), el('small.cut', {}, [JOB[j.state], with_ ? `${with_} attached` : '', j.note].filter(Boolean).join(' · '))),
      j.chat && j.state !== 'waiting' ? el('button.q', { 'aria-label': 'Open ' + title, onclick: () => open(j.chat) }, 'Open') : null,
      j.state === 'failed' ? tap('Try again', { do: 'retry', id: j.id }, title) : null, j.state === 'making' ? null : tap('Remove', { do: 'remove', id: j.id }, title));
  };
  sheet('Overnight queue', el('p.lead', {}, jobs.length ? 'One at a time, each in its own chat. Your PC stays awake until the list is done.' : 'Nothing lined up. Type what to make (and attach a video or photo), then press + and pick “Add to queue”.'),
    ...jobs.map(one), jobs.some((j) => j.state === 'done' || j.state === 'failed') ? el('div.go', {}, tap('Clear finished', { do: 'clear' })) : null);
}
/** Every deleted chat, with a way back. */
async function bin() {
  let list; try { list = (await api('deleted')).chats; } catch (e) { return toast(e.message); }
  const back = async (keys) => { const r = await api('restore', { keys }); chats(); toast(r.back === keys.length ? (r.back === 1 ? 'It’s back.' : `${r.back} chats are back.`) : 'Some couldn’t be put back.'); await bin(); };
  const all = el('button.main', {}, `Restore all ${list.length}`);
  all.onclick = async () => { if (!all.dataset.sure) { all.dataset.sure = 1; all.textContent = `Yes, restore all ${list.length}`; return; } all.disabled = true; try { await back(list.map((c) => c.key)); } catch (e) { toast(e.message); all.disabled = false; } };
  const when = (t) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  sheet('Recently deleted', el('p.lead', {}, list.length ? 'Nothing here is erased. Restore puts a chat back in your list.' : 'Nothing here. Chats you delete will show up here.'), list.length > 1 ? el('div.go.top', {}, all) : null,
    ...list.map((c) => { const b = el('button.q', { 'aria-label': 'Restore ' + c.title }, 'Restore'); b.onclick = doing(b, () => back([c.key])); return el('div.line2', {}, el('span', {}, el('span.bin1', {}, c.title), el('small', {}, 'Deleted ' + when(c.gone))), b); }));
}
async function dropMany(ids) {
  try {
    const r = await api('delete-many', { ids }), n = r.gone.length, what = n === 1 ? 'Chat deleted.' : `${n} chats deleted.`;
    marked = r.kept.length ? new Set(r.kept) : null; chats(); side();
    toast([n ? what : '', r.kept.length ? `${r.kept.length === 1 ? 'One is' : r.kept.length + ' are'} still working, so ${r.kept.length === 1 ? 'it was' : 'they were'} kept.` : ''].filter(Boolean).join(' '),
      n ? { name: 'Undo', go: () => api('undelete', { undo: r.undo }).then((u) => { chats(); toast(u.back === n ? (n === 1 ? 'It’s back.' : 'They’re back.') : 'Some couldn’t be put back.'); }).catch((e) => toast(e.message)) } : null);
  } catch (e) { toast(e.message); side(); }
}
function side() {
  if (S.holding) return; // don't redraw the list under an open menu or name box

  const F = $('find').value.trim() ? [] : S.settings.folders || [], where = (c) => F.length && S.settings.inFolder?.[c.id] ? F.find((f) => f.id === S.settings.inFolder[c.id]) : null;
  const now = new Date(), day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(), names = [['Today', day], ['Yesterday', day - 864e5], ['Last 7 days', day - 6 * 864e5], ['Older', -Infinity]];
  const box = $('chats'), groups = names.map(([n]) => [n, []]);
  for (const c of S.chats) if (!where(c)) groups[names.findIndex(([, t]) => c.at >= t)][1].push(c);
  const top = F.length ? [el('h2', {}, 'Folders'), ...F.flatMap((f) => foldRow(f, S.chats.filter((c) => where(c) === f)))] : [];
  box.replaceChildren(...top, ...groups.filter(([, g]) => g.length).flatMap(([n, g]) => [el('h2', {}, n), ...g.map(row)]));
  if (!S.chats.length && $('find').value.trim()) box.append(el('h2', {}, 'No chats with that word'));
  // Only what's on screen with a tick gets deleted: closing a folder or searching unticks what it hides.
  if (marked) { const seen = shownChats(); for (const id of [...marked]) if (!seen.includes(id)) marked.delete(id); }
  marks();
}
let finding = 0;
async function chats() { const n = ++finding; try { const r = await api('chats?find=' + encodeURIComponent($('find').value)); if (n === finding) { S.chats = r.chats; side(); frame_state(); } } catch {} }
const PC = { checking: 'Checking your PC', on: 'Your PC is on', making: 'Your PC is making something', loading: 'Your PC is loading a model', nopics: 'Picture tools are off on your PC', nochat: 'Chat server is off on your PC', off: 'Can’t reach your PC' };
const STATE = { checking: 'Checking', on: 'Idle', making: 'Making something', loading: 'Loading a model', nopics: 'Picture tools off', nochat: 'Chat server off', off: 'Can’t reach it' };
function pc(s) { S.pc = s; $('pc').textContent = PC[s] || ''; pill(); waiting(); }
/** What the PC is doing, and the button that turns the engine off or on, in the top bar. */
function pill() {
  const s = $('state'), bad = ['nopics', 'nochat', 'off'].includes(S.pc), works = S.busy || ['making', 'loading'].includes(S.pc);
  s.dataset.is = bad ? 'bad' : works ? 'busy' : S.pc === 'on' ? 'on' : ''; $('stateIs').textContent = S.busy && !bad && S.pc !== 'loading' && S.pc !== 'making' ? 'Answering' : STATE[S.pc] || ''; s.setAttribute('aria-label', PC[S.pc] || 'Your PC');
  $('toGo').textContent = S.later || '';
}

// ---------------------------------------------------------------- telemetry: how fast the last answer was, and how hard the PC is working
const gb = (mb) => (mb / 1024).toFixed(1), seg = (part) => el('div.seg', {}, el('i', { style: `width:${Math.max(0, Math.min(100, Math.round(100 * part)))}%` }));
const roomy = matchMedia('(min-width: 1181px)');
function telemetry(on, keep) { if (on && filesOn()) files(false); document.body.classList.toggle('tele', on); $('toTele').setAttribute('aria-pressed', String(on)); if (keep && roomy.matches) try { localStorage.tele = on ? 1 : 0; } catch {} gauges(); if (on) look_at_pc(); }
function gauges() {
  const t = S.stats, g = t?.gpu, card = $('gpu'); card.hidden = !g;
  if (g) card.replaceChildren(el('div', {}, el('b', {}, g.name.replace(/^NVIDIA (GeForce )?/, '')), el('span.q', {}, g.temp + '°C')), seg(g.used / g.total), el('div', {}, el('span.q', {}, 'VRAM'), el('span.num', {}, `${gb(g.used)} / ${gb(g.total)} GB`)));
  if (!document.body.classList.contains('tele')) return;
  const s = S.speed, max = modelNow()?.context, line = (name, is) => el('div.stat', {}, el('span', {}, name), el('span.num', {}, is)), bar = (name, is, part) => el('div.gauge', {}, line(name, is), seg(part)), up = (t?.loaded || [])[0], known = up && S.models.find((m) => m.id === up.model);
  $('gauges').replaceChildren(
    el('section', {}, el('div.stat.first', {}, el('b', {}, 'Last answer'), el('span', {}, S.busy ? 'Answering' : 'Idle')), el(s?.rate ? 'p.fast' : 'p.none', {}, s?.rate ? s.rate.toFixed(1) + ' tokens/s' : 'No answer yet'),
      line('First word', s?.first ? (s.first / 1000).toFixed(2) + ' s' : '–'), line('Time', s?.ms ? (s.ms / 1000).toFixed(1) + ' s' : '–'), line('New text read', s ? s.in.toLocaleString() + ' tokens' : '–'), line('Remembered', s ? s.cached.toLocaleString() + ' tokens' : '–'), line('Written', s ? s.out.toLocaleString() + ' tokens' : '–'), g ? line('Free VRAM', gb(g.total - g.used) + ' GB') : ''),
    el('section', {}, el('h3', {}, 'Hardware'), ...(t ? [...(g ? [bar('GPU memory', `${gb(g.used)} / ${gb(g.total)} GB`, g.used / g.total), bar('GPU load', `${g.load}% · ${g.temp}°C · ${g.watts} W`, g.load / 100)] : []), bar('CPU load', t.cpu + '%', t.cpu / 100), bar('System memory', `${gb(t.mem.used)} / ${gb(t.mem.total)} GB`, t.mem.used / t.mem.total)] : [el('p.none', {}, 'Waiting for your PC')])),
    el('section', {}, el('h3', {}, 'Model'), line('Loaded now', up ? known ? short(known)[1] : up.model : 'None'), max ? bar('This chat', `${(S.tokens || 0).toLocaleString()} / ${Math.round(max / 1024)}K`, (S.tokens || 0) / max) : ''));
}
/** Only while someone is looking at it. */
async function look_at_pc() {
  if (document.hidden || shut !== 'open' || !document.body.classList.contains('tele') && document.body.classList.contains('shut')) return;
  try { S.stats = await api('stats'); } catch { S.stats = null; } gauges();
}
setInterval(look_at_pc, 3000);

// ---------------------------------------------------------------- files: looking at what's on the Mac and the PC. It can't change anything.
Object.assign(ICON, { folder: '<path d="M2.500 13.500v-9h4.300l1.700 2h7v7z"/>', file: '<path d="M5 2.500h5.500L14 6v9.500H5zM10.500 2.500V6H14"/>', picture: '<rect x="2.500" y="3" width="13" height="12" rx="2"/><path d="M2.500 12l3.500-3.500 3 3 2-2 4.500 4"/>', film: '<rect x="2.500" y="4" width="13" height="10" rx="2"/><path d="M7.500 7v4l3.500-2z"/>', locked: '<rect x="4" y="8" width="10" height="7" rx="1.500"/><path d="M6 8V6a3 3 0 0 1 6 0v2"/>', into: '<path d="M7 4l5 5-5 5"/>', back: '<path d="M11 4L6 9l5 5"/>', shut: '<path d="M4.500 4.500l9 9M13.500 4.500l-9 9"/>' });
const F = { place: 'pc', kids: {}, open: new Set(), wait: null, ask: null, view: null, why: null, turn: 0, top: 0, yes: [] };
const bytesOf = (n) => n == null ? '' : n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(1) + ' GB';
const filesOn = () => document.body.classList.contains('files'), atFiles = (b) => api('files', { place: F.place, ...b });
const forget = () => { F.turn++; Object.assign(F, { kids: {}, open: new Set(), wait: null, ask: null, view: null, why: null, top: 0, yes: [] }); };
/** Is p somewhere inside the folder? */
const inside = (p, dir) => p.startsWith(dir.replace(/[\\/]$/, '') + (dir.includes('\\') ? '\\' : '/'));
/** Closing the panel forgets what was open, so a private folder asks again next time. */
function files(on) {
  if (on && document.body.classList.contains('tele')) telemetry(false);
  document.body.classList.toggle('files', on); $('toFiles').setAttribute('aria-pressed', String(on)); forget();
  if (on) { F.place = S.place; browse(''); } else $('files').replaceChildren();
}
/** Opens a folder. Nothing comes back for a private one until the person says yes. */
async function browse(p, sure) {
  const turn = F.turn; F.wait = p; F.ask = F.why = null; tree();
  try {
    const r = await atFiles({ do: 'list', path: p, sure, within: F.yes.findLast((y) => inside(p, y)) }); if (turn !== F.turn) return;
    if (r.asks) F.ask = { name: r.name, go: () => browse(p, true) }; else { if (sure) F.yes.push(p); F.kids[p] = r; F.open.add(p); }
  } catch (e) { if (turn !== F.turn) return; if (p) toast(e.message); else F.why = e.message; }
  F.wait = null; tree();
}
async function peep(f, sure) {
  const turn = F.turn; F.wait = f.path; F.ask = null; tree();
  try {
    const r = await atFiles({ do: 'open', path: f.path, size: f.size, sure, within: F.yes.findLast((y) => inside(f.path, y)) }); if (turn !== F.turn) return;
    if (r.asks) F.ask = { name: r.name, go: () => peep(f, true) }; else F.view = r;
  } catch (e) { if (turn !== F.turn) return; toast(e.message); }
  F.wait = null; tree();
}
async function addSeen(v) {
  const chat = S.chat, r = await atFiles({ do: 'add', pass: v.pass }); if (S.chat !== chat) return;
  if (r.file) S.photos.push(r.file); else S.pastes.push(r.paste);
  tray(); frame_state(); toast(`${v.name} is in the message box.`); if (!roomy.matches) files(false); if (!touch.matches) $('text').focus();
}
function tree() {
  if (!filesOn()) return;
  const box = $('files'), v = F.view, shutIt = el('button.q.icon', { 'aria-label': 'Close files', onclick: () => { files(false); $('toFiles').focus(); } }, icon('shut', 18)); if ($('tree')) F.top = $('tree').scrollTop;
  if (v) {
    const src = '/file?pass=' + v.pass, note = (t) => el('p.note', {}, t), body = el(v.kind === 'text' && /\.(md|markdown)$/i.test(v.name) ? 'div.pi' : 'div', { id: 'seen' });
    if (v.far) body.append(note(v.kind === 'video' ? 'Add it to the chat to watch it, or save a copy.' : 'Save a copy to listen to it.'));
    else if (v.kind === 'image') body.append(el('img', { src, alt: v.name }));
    else if (v.kind === 'video') body.append(el('video', { src, controls: true, playsInline: true, preload: 'metadata' }));
    else if (v.kind === 'audio') body.append(el('audio', { src, controls: true }));
    else if (v.kind === 'text') { if (!v.text.trim()) body.append(note('This file is empty.')); else if (body.classList.contains('pi')) body.insertAdjacentHTML('beforeend', blocks(v.text).join('')); else body.append(el('pre', {}, v.text)); if (v.cut) body.append(note('This is the first part. Save a copy to see all of it.')); }
    else body.append(note('This kind of file can’t be shown here. You can save a copy.'));
    const add = v.kind === 'other' || v.kind === 'audio' || v.kind === 'text' && !v.text.trim() ? null : el('button.main', {}, 'Add to chat'); if (add) add.onclick = async () => { add.disabled = true; add.textContent = 'Adding'; try { await addSeen(v); } catch (e) { toast(e.message); } add.disabled = false; add.textContent = 'Add to chat'; };
    return box.replaceChildren(el('div.teletop', {}, el('button.q.icon', { 'aria-label': 'Back to the list', onclick: () => { F.view = null; tree(); } }, icon('back', 18)), el('h2', { title: v.name }, v.name), shutIt), body, el('div.fbar', {}, el('a.two', { href: src + '&save', download: '' }, 'Save a copy'), add));
  }
  const rows = [], walk = (p, deep) => {
    const k = F.kids[p]; for (const f of k.entries) {
      const on = f.folder && F.open.has(f.path) && F.kids[f.path], kind = f.asks ? 'locked' : f.folder ? 'folder' : isVideo(f.name) ? 'film' : /\.(png|jpe?g|webp|gif)$/i.test(f.name) ? 'picture' : 'file';
      const turn = f.folder ? icon('into', 10) : el('i.gapless'); if (on) turn.classList.add('turn');
      rows.push(el('button.f', { style: `padding-left:${8 + deep * 16}px`, title: f.name, 'aria-expanded': f.folder ? String(!!on) : null, onclick: () => { if (!f.folder) return peep(f); if (!on) return browse(f.path); F.open.delete(f.path); for (const x of Object.keys(F.kids)) if (x === f.path || inside(x, f.path)) { F.open.delete(x); delete F.kids[x]; } tree(); } }, turn, icon(kind, 15), el('span', {}, f.name), el('small', {}, F.wait === f.path ? 'Opening' : f.asks ? 'Asks first' : bytesOf(f.size))));
      if (on) walk(f.path, deep + 1);
    }
    if (!k.entries.length) rows.push(el('p', { style: `padding-left:${deep * 16}px` }, 'Empty')); if (k.more) rows.push(el('p', {}, `And ${k.more.toLocaleString()} more that aren’t shown`));
  };
  if (F.kids['']) walk('', 0); else if (F.why) rows.push(el('p', {}, F.why + ' ', el('button', { onclick: () => browse('') }, 'Try again'))); else rows.push(el('p', {}, 'Opening'));
  box.replaceChildren(el('div.teletop', {}, el('h2', {}, 'Files'), shutIt), S.host === 'mac' ? '' : el('div.which', { role: 'group', 'aria-label': 'Which computer' }, ...['mac', 'pc'].map((p) => el('button', { 'aria-pressed': String(F.place === p), onclick: () => { if (F.place === p) return; forget(); F.place = p; browse(''); } }, p === 'mac' ? 'Mac' : 'PC'))), el('div', { id: 'tree' }, ...rows),
    F.ask ? el('div.fask', { role: 'alertdialog', 'aria-label': 'Open it?' }, el('p', {}, 'Open ', el('b', {}, F.ask.name), F.place === 'mac' ? ' on your Mac?' : ' on your PC?', ' It looks private.'), el('div.fbar', {}, el('button.two', { onclick: () => { F.ask = null; tree(); } }, 'No'), el('button.main', { onclick: F.ask.go }, 'Open'))) : '');
  $('tree').scrollTop = F.top;
}
let shelf = 'all';
let picking = null; // the files picked in the gallery, or nothing when just looking
function picked() {
  const n = picking?.size || 0, bar = $('pickbar'); $('pick').textContent = picking ? 'Done' : 'Select'; bar.hidden = !picking; $('lib').classList.toggle('picking', !!picking);
  if (picking) bar.replaceChildren(el('span', {}, n ? `${n} selected` : 'Pick what you want to delete'), n ? el('button.main', { onclick: (e) => {
    const b = e.currentTarget; if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = `Yes, delete ${n}`; return; }
    b.disabled = true; trash([...picking]).then((r) => { if (r.gone.length) picking = null; library(); }).catch((x) => { toast(x.message); picked(); });
  } }, 'Delete') : '');
}
async function library() {
  for (const b of document.querySelectorAll('[data-shelf]')) b.setAttribute('aria-pressed', String(b.dataset.shelf === shelf));
  page('lib'); picked(); const g = $('lib').querySelector('.grid');
  try {
    const { files } = await api('library');
    if (picking) { for (const f of [...picking]) if (!files.some((x) => x.file === f)) picking.delete(f); picked(); }
    g.replaceChildren(...files.filter((f) => !isSound(f.file) && (shelf === 'all' || isVideo(f.file) === (shelf === 'video'))).map((f) => el('button', { 'aria-label': (picking ? 'Pick ' : 'Open ') + base(f.file), 'aria-pressed': picking ? String(picking.has(f.file)) : null, onclick: (e) => {
      if (!picking) return open(f.chat, () => { fromGallery = true; show(f.file); });
      const on = !picking.has(f.file); if (on) picking.add(f.file); else picking.delete(f.file); e.currentTarget.setAttribute('aria-pressed', String(on)); picked();
    } }, thumb(f.file), isVideo(f.file) ? el('i', {}, 'Video') : null)));
    if (!g.children.length) g.append(el('p.note', {}, 'Pictures and videos you make show up here.'));
  } catch (e) { toast(e.message); }
}
function menu(kind) {
  const m = $('menu'), was = m.dataset.kind; m.hidden = true; m.dataset.kind = ''; for (const b of ['room', 'plus', 'model', 'place', 'level', 'state', 'more']) $(b).setAttribute('aria-expanded', 'false');
  if (!kind || kind === was) return;
  if (kind === 'plus') $('toast').classList.remove('on', 'does'); // it can sit on top of the list
  const row = (t, note, go, on) => el('button.r', { 'aria-current': String(!!on), onclick: () => { menu(null); go(); } }, el('span', {}, t), el('small', {}, note));
  const power1 = S.pi ? row('Restart the engine', 'If it’s stuck', () => power('restart')) : row('Start the engine', 'It’s off now', () => power('start'));
  m.replaceChildren(...(kind === 'place' ? ['mac', 'pc'].filter((p) => S.places[p]).map((p) => row(NAME[p], !S.places[p]?.saved ? 'Connect it first' : S.awake[p] === false ? 'Can’t be reached now' : p === 'mac' ? 'Files on your Mac' : 'Files on your Windows PC', () => { if (S.places[p]?.saved) { S.place = p; frame_state(); } else { opt.place = p; page('opt'); settings(); $(p + 'Key').focus(); } }, S.place === p))
    : kind === 'model' ? S.models.map((x) => { const [, name, use] = short(x); return row(name, use, () => { S.model = x.id; save({ model: x.id }); frame_state(); }, x.id === S.model); })
    : kind === 'level' ? levels()
    : kind === 'state' ? [el('p.about', {}, (PC[S.pc] || 'Your PC') + (S.pi ? '. the engine is on.' : '. the engine is off.')), power1, S.pi ? row('Quit the engine', 'Until your next message', () => power('quit')) : null].filter(Boolean)
    : kind === 'more' ? [row('Settings for this chat', Object.keys(own()).length ? 'Has its own' : 'Same as usual', () => ownSheet()), ...(S.items.length ? [['compact', 'Sum up', 'Makes room'], ['clone', 'Copy this chat', 'Try something else'], ['export', 'Save as a page', 'Downloads it'], ['reload', 'Reload this chat', 'Load changed tools']].map(([c, t, note]) => row(t, note, () => COMMANDS.find(([n]) => n === c)[2](''))) : []), ...(small.matches ? [power1, S.pi ? row('Quit the engine', 'Until your next message', () => power('quit')) : null] : [])].filter(Boolean)
    : [S.busy ? power1 : null, $('text').value.trim() || S.photos.length || S.pastes.length ? row('Add to queue', 'Make it later, in its own chat', addLater) : null, row('Overnight queue', S.later ? `${S.later} to go` : 'Line up videos to make', night), row('Photo, video or file', touch.matches ? 'From your phone' : 'From this computer', () => $('file').click()), row('Picture', 'Make a new one', () => begin('Make a picture of ')), row('Video', 'Make a new one', () => begin('Make a video of ')), row('Saved prompts', saved().length ? `${saved().length} saved` : 'Save ones you reuse', () => prompts()), row('Settings for this chat', Object.keys(own()).length ? 'Has its own' : 'Same as usual', () => ownSheet()), row('Commands', 'Reload, sum up and more', () => { page('talk'); $('text').value = '/'; $('text').focus(); slash(); }), S.items.length ? row('Reload this chat', 'Load changed tools', reload) : null, S.busy ? null : power1, S.pi ? row('Quit the engine', 'Until your next message', () => power('quit')) : null].filter(Boolean)));
  m.style.left = kind === 'level' ? 'auto' : '0'; m.style.right = kind === 'level' ? '0' : 'auto'; m.dataset.kind = kind; m.hidden = false; fit(m); $(kind).setAttribute('aria-expanded', 'true');
}
// ---------------------------------------------------------------- folders, saved prompts and memory: one simple page each
function sheet(title, ...kids) { $('extName').textContent = title; $('extBox').replaceChildren(...kids.filter(Boolean)); if ($('ext').hidden) hide(), page('ext'); $('toSet').setAttribute('aria-current', 'false'); $('toQueue').setAttribute('aria-current', title === 'Overnight queue'); $('toPrompts').setAttribute('aria-current', /prompt/i.test(title)); }
const label = (name, note, field) => el('label.lab', {}, el('span', {}, name), note ? el('small', {}, note) : null, field);
const doing = (b, go) => async () => { b.disabled = true; try { await go(); } catch (e) { toast(e.message); } b.disabled = false; };
/** Make or change a folder. chat is one that should go into it right away. */
function folder(f, chat) {
  const name = el('input.field', { value: f?.name || '', maxLength: 60, placeholder: 'Like: Recipes' }), model = el('select.field', {}, el('option', { value: '' }, 'The one I’m using'), ...S.models.map((m) => el('option', { value: m.id }, short(m)[1]))), say = el('textarea.field', { rows: 5, value: f?.instructions || '', placeholder: 'Like: these chats are about cooking. Give amounts in grams.' });
  model.value = f?.model || ''; if (model.selectedIndex < 0) model.value = '';
  const go = el('button.main', {}, f ? 'Save' : 'Make folder');
  go.onclick = doing(go, async () => { const r = await api('folder', { id: f?.id, name: name.value, model: model.value, instructions: say.value }); S.settings = r.settings; shown.add(r.id); localStorage.shown = JSON.stringify([...shown]); if (chat) { await move(chat, r.id); open(chat); } else { fresh(r.id); side(); toast(f ? 'Saved.' : 'Your folder is ready. Move chats in from their ••• menu.'); } });
  name.onkeydown = (e) => { if (e.key === 'Enter') go.click(); };
  sheet(f ? 'Folder' : 'New folder', label('Name', '', name), label('Model', 'New chats in this folder start with it', model), label('Instructions', 'It follows these in every chat in this folder', say), el('div.go', {}, go)); if (!touch.matches) name.focus();
}
const setOwn = (v) => { if (!S.chat) { S.own = v; return Promise.resolve(); } (S.settings.chats ||= {})[S.chat] = v; return api('own', { chat: S.chat, values: v }).then((r) => { S.settings = r.settings; }).catch((e) => toast(e.message)); };
const WEBS = [['auto', 'When it helps'], ['on', 'Always'], ['off', 'Never']], webNote = (w) => w === 'on' ? 'Sends a search out to the web for every message, so it’s slower and less private' : w === 'off' ? 'Nothing is searched, even if you ask' : 'It decides when a search helps';
/** Settings for just this chat. Empty ones follow the model and Settings. */
function ownSheet() {
  const id = S.chat, v = structuredClone(own()), m = modelNow(), P = (v.params ||= {}), all = S.settings.models[m.id] || {}, usual = 'Same as usual';
  const say = el('textarea.field', { rows: 5, value: v.instructions || '', placeholder: 'Like: only talk Spanish with me here' }), pick = (now, list) => { const s = el('select.field', {}, el('option', { value: '' }, usual), ...list.map(([k, n]) => el('option', { value: k }, n))); s.value = now || ''; if (s.selectedIndex < 0) s.value = ''; return s; };
  const web = pick(v.web, WEBS), deep = m.levels.length > 1 ? pick(v.thinking, m.levels.map((l) => [l, LEVEL[l]])) : null, note = el('small', {}, v.web ? webNote(v.web) : ''); web.onchange = () => { note.textContent = web.value ? webNote(web.value) : ''; };
  const temp = el('input.field', { inputMode: 'decimal', value: P.temperature ?? '', placeholder: `${usual} (${all.params?.temperature ?? 'model default'})` }), max = el('input.field', { inputMode: 'numeric', value: v.maxTokens || '', placeholder: usual }), go = el('button.main', {}, 'Save');
  const back = () => { if (S.chat !== id) return; page('talk'); frame_state(); };
  go.onclick = doing(go, async () => {
    const t = temp.value.trim().replace(',', '.'), n = max.value.trim(); if (t && !(Number(t) >= 0 && Number(t) <= 2)) throw new Error('Temperature goes from 0 to 2.'); if (n && !(Number.isInteger(Number(n)) && Number(n) > 0)) throw new Error('Longest reply has to be a whole number.');
    await setOwn({ instructions: say.value, web: web.value || undefined, thinking: deep?.value || undefined, params: t ? { temperature: Number(t) } : undefined, maxTokens: n ? Math.min(Number(n), m.context) : undefined }); back(); toast('Saved for this chat.');
  });
  sheet('Just this chat', el('p.lead', {}, 'These win over your folder, model and general settings.'), label('Instructions', '', say), deep && label('Thinking', '', deep), label('Web search', '', web), note, label('Temperature', '0 is steady, 2 is wild', temp), label('Longest reply', 'In tokens', max), el('div.go', {}, go, el('button.q', { onclick: async () => { await setOwn({}); back(); toast('This chat is back to your usual settings.'); } }, 'Use my usual settings'), el('button.q', { onclick: back }, 'Cancel')));
}
/** All saved prompts, and the one being changed. */
function prompts(p) {
  if (p) {
    const name = el('input.field', { value: p.name || '', maxLength: 40, placeholder: 'Like: weekly-recap', autocapitalize: 'off', spellcheck: false }), text = el('textarea.field', { rows: 9, value: p.text || '', placeholder: 'Like: Write a 60 second video script about [topic].' }), go = el('button.main', {}, 'Save');
    go.onclick = doing(go, async () => { S.settings = (await api('prompt', { id: p.id, name: name.value, text: text.value })).settings; prompts(); toast('Saved. Type / to use it.'); });
    sheet(p.id ? 'Saved prompt' : 'New prompt', label('Name', 'Type / and this name to use it', name), label('Prompt', 'Put a part you change each time in [brackets]', text), el('div.go', {}, go, el('button.q', { onclick: () => prompts() }, 'Cancel'))); if (!touch.matches) name.focus(); return;
  }
  sheet('Saved prompts', el('p.lead', {}, 'Type / in the message box to use one.'), ...saved().map((x) => el('div.line2', {}, el('span', {}, '/' + x.name, el('small.cut', {}, x.text)), el('button.q', { onclick: () => usePrompt(x) }, 'Use'), el('button.q', { onclick: () => prompts(x) }, 'Edit'), sureButton('Delete', async () => { S.settings = (await api('prompt', { id: x.id, remove: true })).settings; prompts(); }))), el('div.go', {}, el('button.main', { onclick: () => prompts({}) }, 'New prompt')));
}
/** A button that has to be pressed twice. */
const sureButton = (t, go) => el('button.q', { onclick: (e) => { if (e.target.dataset.sure) return go().catch((x) => toast(x.message)); e.target.dataset.sure = 1; e.target.textContent = 'Press again'; } }, t);
async function memory() {
  let list; try { list = (await api('memory')).facts; } catch (e) { return toast(e.message); }
  const on = S.settings.memory !== false, add = el('input.field', { maxLength: 300, placeholder: 'Like: I like short answers', 'aria-label': 'Something to remember' }), go = el('button.main', {}, 'Add');
  go.onclick = doing(go, async () => { await api('memory', { text: add.value }); await memory(); }); add.onkeydown = (e) => { if (e.key === 'Enter') go.click(); };
  sheet('Memory', el('div.line2', {}, el('span', {}, 'Remember things about me', el('small', {}, on ? 'It saves lasting facts you tell it, and every chat can use them' : 'Off. Nothing is saved or used, but the list below is kept')), el('button.q', { 'aria-pressed': String(on), onclick: async () => { S.settings.memory = !on; await save({ memory: !on }); memory(); } }, on ? 'On' : 'Off')),
    ...list.slice().reverse().map((f) => el('div.line2', {}, el('span', {}, f.text, el('small', {}, new Date(f.at).toLocaleDateString([], { month: 'short', day: 'numeric' }))), el('button.q', { 'aria-label': 'Forget: ' + f.text, onclick: () => api('memory', { remove: f.id }).then(memory).catch((e) => toast(e.message)) }, 'Forget'))),
    list.length ? null : el('p.lead', {}, 'Nothing yet. Tell it something like “remember that I like short answers”, or add it here.'), el('div.go', {}, add, go), list.length > 1 ? el('div.go', {}, sureButton('Forget everything', async () => { await api('memory', { all: true }); await memory(); })) : null);
}
/** Thinking levels, under the models. Only the ones this model has. */
function levels() {
  const m = modelNow(); if (!m || m.levels.length < 2) return [];
  const now = levelNow();
  return [el('div.levels', {}, el('span', {}, 'Thinking'), el('small', {}, 'More is slower, but better on hard questions'), el('div', {}, ...m.levels.map((l) => el('button.q', { 'aria-pressed': String(l === now), onclick: () => { think(l); $('menu').dataset.kind = ''; menu('level'); } }, LEVEL[l]))))];
}
/** What the room meter says when it's pressed. */
function meter() {
  const max = modelNow().context, n = S.tokens, m = $('meter'), show = m.hidden; menu(null); m.hidden = !show; $('room').setAttribute('aria-expanded', String(show)); if (!show) return;
  m.replaceChildren(el('b', {}, `${Math.min(Math.round(100 * n / max), 100)}% full`), el('p', {}, `Uses ${n.toLocaleString()} of the ${max.toLocaleString()} tokens ${short(modelNow())[1]} can remember. Summing up shortens the older messages for the model. You still see them all.`), el('button.main', { onclick: () => { m.hidden = true; sum(); }, disabled: S.busy }, 'Sum up'));
}
/** The part of the settings that connects a computer's files. The saved key is never shown. */
function placeLine(p) {
  const at = S.places[p], what = p === 'mac' ? 'Mac' : 'PC';
  const url = el('input.field', { value: at.url, 'aria-label': what + ' address', spellcheck: false, autocapitalize: 'off' }), key = el('input.field', { id: p + 'Key', type: 'password', placeholder: at.saved ? 'Saved. Paste a new one to change it' : 'Paste the Open Terminal key', 'aria-label': 'Key', autocomplete: 'off' });
  const go = el('button.main', { onclick: async () => { go.disabled = true; go.textContent = 'Checking'; try { S.places[p] = await api('place', { place: p, url: url.value, key: key.value }); opt.place = null; toast(`Your ${what} is connected.`); frame_state(); settings(); } catch (e) { toast(e.message); go.disabled = false; go.textContent = 'Connect'; } } }, 'Connect');
  const off = at.saved ? el('button.q', { onclick: () => api('place', { place: p, remove: true }).then((r) => { S.places[p] = r; opt.place = null; frame_state(); settings(); }).catch((e) => toast(e.message)) }, 'Disconnect') : null;
  const shown = opt.place === p, fold = el('button.fold', { id: p + 'Fold', 'aria-expanded': String(shown), onclick: () => { opt.place = shown ? null : p; settings(); $(p + 'Fold').focus(); } }, el('span', {}, 'Your ' + what, el('small', {}, at.saved ? 'Connected' : `Lets a chat use the files on your ${what}`)), el('i'));
  return el('div.pc', {}, fold, ...(shown ? [url, key, el('div', {}, go, off)] : []));
}
/** This device's lock, and who else may open Vanta. */
async function devices() {
  const box = $('devices'); if (!box) return;
  try {
    const r = await api('devices'), me = r.devices.find((d) => d.me), sent = (b) => api('device', b).then(devices).catch((e) => toast(e.message));
    S.waiting = r.waiting.length;
    const line = (name, note, ...btns) => el('div.line2', {}, el('span', {}, name, el('small', {}, note)), ...btns);
    box.replaceChildren(...r.waiting.map((w) => line(w.name, `Wants in. Only allow it if it shows ${w.code.replace(/(...)/, '$1 ')}`, el('button.main', { onclick: () => sent({ id: w.id, allow: true, lock: w.name !== 'Mac' }) }, 'Allow'), el('button.q', { onclick: () => sent({ id: w.id }) }, 'No'))),
      ...r.devices.map((d) => line(d.name, d.me ? (me.lock ? 'This device. Locks after 5 minutes' : 'This device. No lock') : 'Last used ' + new Date(d.seen).toLocaleDateString([], { month: 'short', day: 'numeric' }), d.me && me.lock ? el('button.q', { onclick: () => api('lock', {}).then(gate) }, 'Lock now') : null, !d.me ? null : me.lock ? el('button.q', { onclick: () => knock('me').then(lockOff).catch((e) => toast(e.message)) }, 'Turn lock off') : el('button.q', { onclick: () => api('lock-on', {}).then(gate).catch((e) => toast(e.message)) }, 'Turn lock on'), d.me ? null : el('button.q', { onclick: (e) => { if (e.target.textContent === 'Remove') e.target.textContent = 'Tap again to remove'; else sent({ id: d.id }); } }, 'Remove'))));
  } catch (e) { toast(e.message); }
}
let toastT;
function toast(t, act) {
  const b = $('toast'), off = () => b.classList.remove('on', 'does'); b.replaceChildren(el('span', {}, t), act ? el('button', { onclick: () => { off(); act.go(); } }, act.name) : '');
  b.classList.toggle('does', !!act); b.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(off, act ? 10000 : 5000);
}

// ---------------------------------------------------------------- color
const TONES = [['day', 'Day and night'], ['mac', 'Match this device'], ['graphite', 'Graphite', '#141312'], ['midnight', 'Midnight', '#16203a'], ['porcelain', 'Porcelain', '#f7f8f8']];
const macDark = matchMedia('(prefers-color-scheme: dark)');
/** Porcelain from 7 AM to 7 PM and Graphite at night, or whatever the Mac is set to, or one fixed color. */
function tint() {
  const t = S.settings.tone || 'day', h = new Date().getHours();
  const now = t === 'day' ? (h >= 7 && h < 19 ? 'porcelain' : 'graphite') : t === 'mac' ? (macDark.matches ? 'graphite' : 'porcelain') : t;
  if (document.documentElement.dataset.tone !== now) document.documentElement.dataset.tone = now;
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
}
macDark.addEventListener('change', tint); setInterval(tint, 30000); document.addEventListener('visibilitychange', tint);

// ---------------------------------------------------------------- text size and font, kept on each device by itself
const SIZES = [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']], FONTS = [['inter', 'Inter'], ['own', 'This device’s own']];
/** Small on a Mac until something else is picked, normal everywhere else. */
const looks = () => { let s, f; try { s = localStorage.size; f = localStorage.font; } catch {} return { size: SIZES.some(([x]) => x === s) ? s : /Mac/.test(navigator.platform) && !navigator.maxTouchPoints ? 'small' : 'normal', font: f === 'own' ? 'own' : 'inter' }; };
function dress(k, v) { if (k) try { localStorage[k] = v; } catch {} const l = looks(), d = document.documentElement.dataset; d.size = l.size; d.font = l.font; if (k) { size(); settings(); } }
dress();

// ---------------------------------------------------------------- settings
const save = (b) => { if (b.model) S.settings.model = b.model; return api('settings', b).then((r) => { S.settings = r.settings; }).catch((e) => toast(e.message)); };
const LEVEL = { off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
const opt = { id: null }; let saveT, rulesT;
function settings() {
  const m = S.models.find((x) => x.id === opt.id) || modelNow(); if (!m) return;
  opt.id = m.id;
  const v = structuredClone(S.settings.models[m.id] || {}), box = $('set');
  const keep = () => { S.settings.models[m.id] = v; clearTimeout(saveT); saveT = setTimeout(() => save({ id: m.id, values: v }), 300); };
  const line = (name, note, ...c) => el('div.line2', {}, el('span', {}, name, el('small', {}, note)), ...c);
  const tone = S.settings.tone || 'day', say = el('textarea', { rows: 2, value: v.instructions || '', placeholder: 'Like: keep answers short', 'aria-label': 'Instructions for this model' });
  say.oninput = () => { v.instructions = say.value; keep(); };
  const group = (t, note) => el('h2.grp', { 'data-name': t }, t, note ? el('small', {}, note) : null), sw = (name, on, go) => el('button.sw', { role: 'switch', 'aria-label': name, 'aria-checked': String(on), onclick: go }, el('i')), flip = (k, name, note) => line(name, note, sw(name, pref(k), async () => { const on = !pref(k); S.settings[k] = on; await save({ [k]: on }); settings(); if (/^fold/.test(k)) redraw(); }));
  const choose = (k, name, note, list) => { const s = el('select.field', { 'aria-label': name, onchange: async () => { S.settings[k] = s.value; await save({ [k]: s.value }); settings(); } }, ...list.map(([v, n]) => el('option', { value: v }, n))); s.value = pref(k); return line(name, note, s); };
  const rules = el('textarea', { rows: 2, value: pref('instructions'), placeholder: 'Like: keep answers short', 'aria-label': 'Instructions for every model' }); rules.oninput = () => { S.settings.instructions = rules.value; clearTimeout(rulesT); rulesT = setTimeout(() => save({ instructions: rules.value }), 400); };
  const kids = [
    group('Look'),
    ...[['size', 'Text size', SIZES], ['font', 'Font', FONTS]].map(([k, name, list]) => el('div.line2.tall', {}, el('span', {}, name, el('small', {}, 'Only on this device')), el('div.tones', { role: 'group', 'aria-label': name }, ...list.map(([v, n]) => el('button.q', { 'aria-pressed': String(looks()[k] === v), style: v === 'own' ? 'font-family:system-ui,sans-serif' : null, onclick: () => dress(k, v) }, n))))),
    el('div.line2.tall', {}, el('span', {}, 'Color', el('small', {}, tone === 'day' ? 'Porcelain from 7 AM to 7 PM, then Graphite' : tone === 'mac' ? 'Porcelain in light mode, Graphite in dark mode' : 'Stays the same all day')), el('div.tones', {}, ...TONES.map(([id, n, c]) => el('button.q', { 'aria-pressed': String(id === tone), onclick: () => { S.settings.tone = id; tint(); save({ tone: id }); settings(); } }, el('i', { style: 'background:' + (c || 'linear-gradient(90deg,#f7f8f8 50%,#141312 50%)') }), n)))),
    group('Chats'), flip('followUps', 'Suggest follow-up questions', 'Three ideas under each answer. It’s one small extra request, only when your PC is free'), touch.matches ? null : line('Tell me when pictures are done', 'Shows an alert when Vanta isn’t in front', sw('Tell me when pictures are done', !!S.settings.alerts, async () => { let on = !S.settings.alerts; if (on && await Notification.requestPermission() !== 'granted') { on = false; toast('Your browser is blocking alerts for Vanta. Allow them in its settings, then try again.'); } S.settings.alerts = on; await save({ alerts: on }); settings(); })),
    line('Recently deleted', 'Chats you deleted, with a way to put them back', el('button.q', { 'aria-label': 'Open recently deleted', onclick: bin }, 'Open')),
    group('Answers'), el('div.line2.tall', {}, el('span', {}, 'Instructions', el('small', {}, 'How it should answer you, in every chat'), rules)), choose('web', 'Web search', webNote(pref('web')), WEBS),
    line('Memory', S.settings.memory === false ? 'Off' : 'What it remembers about you', el('button.q', { onclick: memory }, 'Open')),
    group('One model', 'Only for the model you pick here'),
    el('div.tabs', {}, ...S.models.map((x) => el('button.q', { 'aria-pressed': String(x.id === m.id), onclick: () => { opt.id = x.id; settings(); } }, short(x)[1]))),
    el('div.line2.tall', {}, el('span', {}, 'Instructions', el('small', {}, `Only ${short(m)[1]} follows these`)), say)];
  if (m.levels.length > 1) { const s = el('select.field', { 'aria-label': 'Thinking', onchange: () => { if (s.value) v.thinking = s.value; else delete v.thinking; keep(); } }, el('option', { value: '' }, 'Default'), ...m.levels.map((l) => el('option', { value: l }, LEVEL[l]))); s.value = v.thinking || ''; kids.push(line('Thinking', 'More is slower, but better on hard questions', s)); }
  kids.push(...updateLines(group, line, flip), group('Files', 'Vanta can already use the files on the PC it runs on'), S.host === 'mac' ? null : placeLine('mac'), group('Devices', 'Who can open Vanta'), el('div', { id: 'devices' }));
  const top = $('opt').scrollTop, side = $('jump')?.scrollLeft || 0, had = box.contains(document.activeElement) && document.activeElement.getAttribute('aria-label'), who = [...($('devices')?.childNodes || [])], parts = [];
  for (const k of kids.filter(Boolean)) if (k.matches('.grp')) parts.push(el('section', { 'data-name': k.dataset.name }, k, el('div.sheet'))); else parts.at(-1).lastChild.append(k);
  box.replaceChildren(el('nav', { id: 'jump', 'aria-label': 'Settings sections' }, ...parts.map((x) => el('button.q', { onclick: () => { opt.jumped = Date.now(); x.scrollIntoView(); here(x.dataset.name); } }, x.dataset.name))), ...parts);
  $('jump').scrollLeft = side; if (had) [...box.querySelectorAll('[aria-label]')].find((x) => x.getAttribute('aria-label') === had)?.focus({ preventScroll: true }); $('devices').append(...who); $('opt').scrollTop = top; if (!who.length) devices(); here();
}
/** Marks the section you're looking at in the row of links. */
function here(name) {
  const all = [...document.querySelectorAll('#set section')], end = $('opt').scrollTop + $('opt').clientHeight >= $('opt').scrollHeight - 2;
  name ||= $('opt').scrollTop < 8 ? all[0]?.dataset.name : end ? all.at(-1)?.dataset.name : (all.filter((x) => x.getBoundingClientRect().top < $('jump').getBoundingClientRect().bottom + 24).at(-1) || all[0])?.dataset.name;
  for (const b of $('jump')?.children || []) { const on = b.textContent === name; if (on && b.getAttribute('aria-current') !== 'true') $('jump').scrollLeft = b.offsetLeft - $('jump').clientWidth / 2 + b.offsetWidth / 2; b.setAttribute('aria-current', String(on)); }
}
$('opt').addEventListener('scroll', () => { if (Date.now() - (opt.jumped || 0) > 300) here(); }, { passive: true });

// ---------------------------------------------------------------- new versions of Vanta
let up = null, runs = null; // up: what the PC knows about updates. runs: the version this page came from
async function lookUpdate() {
  try { up = await api('update'); } catch { return; }
  const n = up.next, bad = up.last && !up.last.ok && up.last.to === n?.version; $('newer').hidden = !up.able || !n || up.quiet || bad; if (!$('opt').hidden) settings();
  if (!$('ext').hidden && $('extName').textContent === 'Update Vanta' && !$('swap')) n ? updateSheet() : page('talk');
}
$('newer').onclick = () => updateSheet();
const updateDo = async (b) => { up = await api('update', b); };
function swapping(t) { $('swap')?.remove(); document.body.append(el('div', { id: 'swap', role: 'status' }, el('b', {}, t), el('span', {}, 'This usually takes less than a minute. The page comes back by itself.'))); }
async function changeVersion(b) {
  const draft = $('text').value; await updateDo(b); try { sessionStorage.updating = JSON.stringify({ from: runs, draft, back: b.do === 'back' }); } catch {}
  swapping(b.do === 'back' ? 'Going back to the version before' : 'Updating Vanta');
}
/** The PC says which version it is each time this page connects. After a change this page is from the old one, so it loads again. */
function sameVersion(v) {
  if (runs === null) runs = v; let was = null; try { was = JSON.parse(sessionStorage.updating || 'null'); } catch {}
  if (v !== runs) { if (was || !$('text').value.trim() && !S.photos.length && !S.pastes.length) return location.reload(); return toast('Vanta was updated. Load this page again when you’re ready.', { name: 'Load it', go: () => location.reload() }); }
  if (!was) return lookUpdate();
  try { delete sessionStorage.updating; } catch {} $('swap')?.remove(); if (was.draft && !$('text').value) { $('text').value = was.draft; size(); frame_state(); }
  lookUpdate().then(() => toast(v === was.from ? 'The update didn’t work, so Vanta went back to the version before. Your chats and settings are fine.' : was.back ? 'Vanta is back to the version before.' : 'Vanta is updated.'));
}
function updateSheet() {
  const n = up?.next; if (!n) return; const bad = up.last && !up.last.ok && up.last.to === n.version, link = up.page && el('a', { href: up.page, target: '_blank', rel: 'noreferrer' }, 'Vanta’s page');
  const go = el('button.main', {}, bad ? 'Try again' : 'Update'); go.onclick = async () => { go.disabled = true; go.textContent = 'Downloading'; try { await changeVersion({ do: 'go', version: n.version }); } catch (e) { toast(e.message); go.disabled = false; go.textContent = 'Update'; } };
  const later = el('button.q', { onclick: () => { if (up.here) updateDo({ do: 'skip', version: n.version }).catch(() => {}); page('talk'); } }, up.here ? 'Skip this version' : 'Close');
  sheet('Update Vanta', el('p.lead', {}, 'A new version of Vanta is ready.'), n.notes.length && el('ul.news', {}, ...n.notes.map((t) => el('li', {}, t))),
    bad && el('p.lead', {}, 'Last time it didn’t work, so Vanta went back to the version before. ' + (up.last.why || '')),
    el('p.lead', {}, ...(n.byHand ? ['This one also changes the bigger parts, so it needs the installer. Download it from ', link || 'Vanta’s page', ', and pick the same folder. Your chats, settings and model stay.'] : !up.here ? ['To install it, open Vanta on the PC itself.'] : [`It downloads ${n.size > 1e6 ? (n.size / 1e6).toFixed(1) + ' MB' : Math.ceil(n.size / 1e3) + ' KB'} and starts Vanta again. Your chats, settings and model stay. If it doesn’t work, Vanta goes back to the version you have now by itself.`])),
    el('div.go', {}, up.here && !n.byHand && go, later));
}
function updateLines(group, line, flip) {
  if (!up?.version) return []; const n = up.next, when = up.checked ? 'Looked ' + new Date(up.checked).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Not looked yet';
  const look = el('button.q', {}, 'Look now'); look.onclick = doing(look, async () => { await updateDo({ do: 'check' }); toast(up.trouble || (up.next ? 'There’s an update.' : 'You have the newest version.')); settings(); });
  return [group('Updates', up.able ? null : 'This copy doesn’t update itself'), line('Vanta ' + up.version, n ? 'Vanta ' + n.version + ' is ready' : up.trouble || (up.checked ? 'The newest version. ' : '') + when, up.able && n ? el('button.q', { onclick: updateSheet }, 'See it') : up.able && up.here ? look : null),
    up.able ? flip('updates', 'Look for updates', 'Once a day your PC asks GitHub for the newest version. Nothing about you is sent, and nothing is installed until you say so') : null,
    up.able && up.before && up.here ? line('Go back to ' + up.before, 'If the new version gives you trouble', sureButton('Go back', () => changeVersion({ do: 'back' }))) : null].filter(Boolean);
}

// ---------------------------------------------------------------- live updates
function live(e) {
  if (e.type === 'chats') return chats();
  if (e.type === 'version') return sameVersion(e.version);
  if (e.type === 'update') return lookUpdate();
  if (e.type === 'gone') { marked?.delete(e.id); if (e.id === S.chat) { if ($('talk').hidden) { S.chat = null; S.items = []; history(null); redraw(); } else { const open_ = !document.body.classList.contains('shut'); fresh(); if (open_) document.body.classList.remove('shut'); } } return; }
  if (e.type === 'pc') return pc(e.state);
  if (e.type === 'later') { S.later = e.left; pill(); if (!$('ext').hidden && $('extName').textContent === 'Overnight queue') night(); return; }
  if (e.type === 'settings') { S.settings = e.settings; side(); frame_state(); return; }
  if (e.type === 'pi') {
    S.pi = e.on; frame_state(); if (!$('opt').hidden) settings(); if (!e.again) return; if (e.on) extras();
    if (S.chat && !$('talk').hidden) open(S.chat); else if (S.chat) { const id = S.chat; api('chat?id=' + encodeURIComponent(id)).then((c) => { if (S.chat === id) { Object.assign(S, { items: c.items, busy: c.busy, status: c.status, tokens: c.tokens, next: c.next, queue: c.queue }); redraw(); } }).catch(() => {}); }
    return;
  }
  if (e.type === 'files') {
    for (const f of e.gone || []) S.gone.add(f); for (const f of e.back || []) S.gone.delete(f);
    if (!$('lib').hidden) library(); if (S.items.some((m) => [m.from, ...(m.photos || []), ...(m.files || [])].some((f) => (e.gone || e.back).includes(f)))) redraw(); return;
  }
  if (e.type === 'memory') { if (!$('ext').hidden && $('extName').textContent === 'Memory' && document.activeElement?.tagName !== 'INPUT') memory(); return; }
  if (e.type === 'reloaded') { api('shape').then((r) => { S.models = r.models; S.level = r.level; S.settings = r.settings; frame_state(); }).catch(() => {}); extras(); if (e.id && e.id === S.chat && !$('talk').hidden) open(e.id); return; }
  if (e.type === 'awake') { S.awake = e.awake; return asleep(); }
  if (e.type === 'devices') { if (e.waiting > S.waiting) toast('A new device wants to use Vanta. Check Settings.'); S.waiting = e.waiting; if (!$('opt').hidden) devices(); return; }
  if (e.type === 'busy' && !e.busy && e.made && S.settings.alerts && !touch.matches && (document.hidden || !document.hasFocus()) && Notification.permission === 'granted') { const n = new Notification('Vanta', { body: e.made > 1 ? 'Your pictures are ready.' : 'It’s ready.', tag: e.chat }); n.onclick = () => { focus(); open(e.chat); n.close(); }; }
  if (e.chat !== S.chat) return;
  if (e.type === 'item') {
    const i = S.items.findIndex((m) => m.id === e.item.id), old = S.items[i];
    if (e.item.files?.length && old?.state === 'run') S.fresh.add(e.item.id);
    if (old?.ratio) e.item.ratio = old.ratio;
    if (i < 0) S.items.push(e.item); else S.items[i] = e.item;
    if (e.item.who === 'me') { stick = true; glide = Date.now() + 600; }
    mark(e.item); frame_state();
  } else if (e.type === 'delta') { const m = S.items.find((x) => x.id === e.id); if (m) { m[e.k] += e.d; mark(m); } }
  else if (e.type === 'drop') { S.items = S.items.filter((m) => m.id !== e.id); nodes.get(e.id)?.remove(); nodes.delete(e.id); }
  else if (e.type === 'next') { S.next = e.next; ideas(); }
  else if (e.type === 'queue') { S.queue = e.queue; queue(); }
  else if (e.type === 'busy') { S.busy = e.busy; S.status = null; frame_state(); waiting(); if (!e.busy && speakNext) { speakNext = null; const last = S.items[S.items.length - 1]; if (last?.who === 'pi' && last.text) read(last.text, null); } }
  else if (e.type === 'speed') { S.speed = e.speed; gauges(); }
  else if (e.type === 'tokens') { S.tokens = e.tokens; frame_state(); }
  else if (e.type === 'again') { const id = S.chat; api('chat?id=' + encodeURIComponent(id)).then((c) => { if (S.chat !== id) return; Object.assign(S, { items: c.items, busy: c.busy, status: c.status, tokens: c.tokens, next: c.next, queue: c.queue }); redraw(); }).catch(() => {}); }
  else if (e.type === 'status') { S.status = e.status; waiting(); }
  else if (e.type === 'toast') toast(e.text);
}
let lost = false, feed = null;
function connect() {
  if (feed) feed.close();
  const src = feed = new EventSource('/events');
  src.onmessage = (m) => live(JSON.parse(m.data));
  src.onopen = () => { $('offline').hidden = true; if (lost) { lost = false; $('toast').classList.remove('on'); chats(); if (S.chat && !$('talk').hidden) open(S.chat); } };
  src.onerror = () => { if (!lost) { lost = true; setTimeout(() => { if (lost) $('offline').hidden = false; }, 3000); } if (src.readyState === 2) { src.close(); feed = null; setTimeout(check, 1500); } };
}
setInterval(() => { for (const t of document.querySelectorAll('[data-since]')) t.textContent = t.textContent.replace(/\d+:\d\d$/, clock(Date.now() - t.dataset.since)); }, 1000);

// ---------------------------------------------------------------- buttons and keys
$('new').onclick = () => fresh(); $('outfold').onclick = () => { S.folder = null; frame_state(); }; $('toLib').onclick = () => { picking = null; library(); };
$('choose').onclick = () => choose(!marked); $('newdir').onclick = () => folder(); $('toSet').onclick = () => { opt.id = S.model; $('set').replaceChildren(); page('opt'); settings(); };
$('send').onclick = send; $('stop').onclick = () => { S.status = 'Stopping'; waiting(); const id = S.chat; api('stop', { chat: id }).then((r) => {
  // Messages that were still waiting come back to the box instead of going out.
  if (r.back?.length && S.chat === id) giveBack(r.back);
}).catch((e) => toast(e.message)); };
$('level').onclick = () => menu('level'); $('state').onclick = () => menu('state'); $('more').onclick = () => menu('more'); $('mine').onclick = () => ownSheet();
$('toChat').onclick = () => { hide(); page('talk'); }; $('toQueue').onclick = night; $('toPrompts').onclick = () => prompts();
$('toFiles').onclick = () => files(!filesOn()); $('toTele').onclick = () => telemetry(!document.body.classList.contains('tele'), true); $('shutTele').onclick = () => { telemetry(false, true); $('toTele').focus(); };
/** Light or dark with one press. Undo brings back what Settings had, like Day and night. */
$('shade').onclick = () => {
  const was = S.settings.tone || 'day', to = document.documentElement.dataset.tone === 'porcelain' ? 'graphite' : 'porcelain', set = (t) => { S.settings.tone = t; tint(); save({ tone: t }); if (!$('opt').hidden) settings(); };
  set(to); toast(`Color is ${to === 'graphite' ? 'Graphite' : 'Porcelain'} now.`, { name: 'Undo', go: () => set(was) });
};
$('newKey').textContent = touch.matches ? '' : /Mac/.test(navigator.userAgent) ? '⌘ K' : 'Ctrl K';
document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k' && shut === 'open') { e.preventDefault(); fresh(); } });
$('mic').onclick = talk; $('plus').onclick = () => menu('plus'); $('model').onclick = () => menu('model'); $('place').onclick = () => menu('place');
$('room').onclick = meter; $('sumup').onclick = () => sum(); $('unback').onclick = unchange; $('pion').onclick = () => power('start');
$('text').oninput = () => { size(); frame_state(); slash(); };
$('text').onkeydown = (e) => {
  if ($('menu').dataset.kind === 'slash' && !e.isComposing) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pick += e.key === 'ArrowDown' ? 1 : -1; return slash(true); }
    if (e.key === 'Tab') { e.preventDefault(); return $('menu').children[pick].click(); }
    if (e.key === 'Enter' && !e.shiftKey) { // Enter still runs it, as before
      e.preventDefault(); const row = $('menu').children[pick], name = row.firstChild.textContent; row.click();
      if ($('text').value.trim() === name && !S.more.some((c) => '/' + c.name === name)) { $('text').value = ''; size(); frame_state(); command(name); } return;
    }
  }
  const cmd = e.metaKey || e.ctrlKey;
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch.matches && (cmd || pref('sendKey') === 'enter')) { e.preventDefault(); send(); }
};
$('file').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
new ResizeObserver(() => { if (stick && !holding) down(Date.now() < glide); }).observe($('list'));
// Only the person's own scrolling lets go of the bottom; pictures changing size don't.
let hand = 0;
for (const e of ['wheel', 'touchmove', 'pointerdown', 'keydown']) $('scroll').addEventListener(e, () => { hand = Date.now(); }, { passive: true });
/** Follows the answer only from the end: the smallest scroll up lets go, scrolling back down picks it up again. */
let was = 0, away = 0, finger = 0;
const freed = () => { if ($('scroll').scrollTop > 0) { stick = false; glide = 0; away = Date.now(); } };
$('scroll').addEventListener('wheel', (e) => { if (e.deltaY < 0) freed(); }, { passive: true });
$('scroll').addEventListener('touchstart', (e) => {
  finger = e.touches[0].clientY; holding = true; hand = Date.now();
  // Listened for on the touched line itself: it may be redrawn under the finger, and then only it hears the end.
  const t = e.target, end = (x) => { if (x.touches.length) return; for (const n of ['touchend', 'touchcancel']) t.removeEventListener(n, end); hand = Date.now(); setTimeout(() => { holding = false; }, 80); };
  for (const n of ['touchend', 'touchcancel']) t.addEventListener(n, end, { passive: true });
}, { passive: true });
$('scroll').addEventListener('touchmove', (e) => { const y = e.touches[0].clientY; if (y > finger + 2) freed(); finger = y; }, { passive: true });
$('scroll').onscroll = () => {
  const s = $('scroll'), top = s.scrollTop, up = top < was - .5; was = top;
  if (Date.now() - away < 150) return;
  if (s.scrollHeight - top - s.clientHeight < 1) stick = true; else if (up && Date.now() - hand < 1500) freed(); else if (!up && near()) stick = true;
};
for (const b of document.querySelectorAll('[data-shelf]')) b.onclick = () => { shelf = b.dataset.shelf; library(); };
$('pick').onclick = () => { picking = picking ? null : new Set(); library(); };
for (const b of document.querySelectorAll('[data-do=rail]')) b.onclick = () => document.body.classList.toggle('shut');
for (const b of document.querySelectorAll('[data-start]')) b.onclick = () => b.dataset.start === 'photo' ? $('file').click() : begin(b.dataset.start);
// On a phone, the chat list follows the finger: swipe right anywhere to pull it out, swipe left to put it back.
let pull = null;
const sideways = (n) => { for (; n && n !== document.body; n = n.parentElement) if (n.scrollLeft > 0 && /auto|scroll/.test(getComputedStyle(n).overflowX)) return true; return false; };
const letGo = (open_) => {
  const r = $('rail'), was = pull; pull = null; if (!was?.on) return;
  r.getBoundingClientRect(); r.style.transition = r.style.marginLeft = r.style.visibility = '';
  document.body.classList.toggle('shut', !open_); if (open_ && !was.open) document.activeElement?.blur();
};
document.addEventListener('touchstart', (e) => {
  if (pull) return letGo(pull.open);
  const t = e.touches[0], open_ = !document.body.classList.contains('shut');
  if (!small.matches || shut !== 'open' || e.touches.length > 1 || !$('view').hidden || !$('menu').hidden || document.body.classList.contains('tele') && !open_) return;
  if (e.target.closest('input[type=range],select,video,audio') || e.target.matches('input') && e.target === document.activeElement || !getSelection().isCollapsed) return;
  if (e.target === $('text') && $('text').selectionStart !== $('text').selectionEnd) return;
  pull = { x: t.clientX, y: t.clientY, open: open_, on: false, last: t.clientX, at: e.timeStamp, speed: 0, from: e.target };
}, { passive: true });
document.addEventListener('touchmove', (e) => {
  if (!pull) return; const t = e.touches[0], dx = t.clientX - pull.x, dy = t.clientY - pull.y, r = $('rail');
  if (!pull.on) {
    if (Math.hypot(dx, dy) < 10) return;
    // Up and down is scrolling, and a wide table or code block scrolls back to its start first.
    if (Math.abs(dx) < 1.5 * Math.abs(dy) || dx > 0 === pull.open || !getSelection().isCollapsed || !pull.open && sideways(pull.from)) { pull = null; return; }
    pull.on = true; pull.x = t.clientX; r.style.transition = 'none'; r.style.visibility = 'visible';
  }
  const w = r.offsetWidth, go = t.clientX - pull.x; pull.out = Math.min(Math.max((pull.open ? w : 0) + go, 0), w) / w; r.style.marginLeft = (pull.out - 1) * w + 'px';
  if (e.timeStamp > pull.at) pull.speed = .5 * pull.speed + .5 * (t.clientX - pull.last) / Math.max(e.timeStamp - pull.at, 8); pull.last = t.clientX; pull.at = e.timeStamp;
}, { passive: true }); // passive, so the phone never waits for the page before it scrolls; touch-action in the styles keeps sideways swipes free
document.addEventListener('touchend', (e) => { if (pull) letGo(e.timeStamp - pull.at < 100 && Math.abs(pull.speed) > .3 ? pull.speed > 0 : pull.out > (pull.open ? .65 : .35)); });
document.addEventListener('touchcancel', () => { if (pull) letGo(pull.open); });
// On a phone, touching anything next to the open chat list closes it. The message box also gets the cursor, other buttons wait for the next tap.
for (const m of document.querySelectorAll('main')) m.addEventListener('click', (e) => {
  if (!small.matches || document.body.classList.contains('shut')) return;
  document.body.classList.add('shut'); if (e.target !== $('text')) { e.preventDefault(); e.stopPropagation(); }
}, true);
$('text').addEventListener('focus', () => { if (small.matches) document.body.classList.add('shut'); });
// The sidebar's edge can be dragged. Each device keeps its own width, and a double-click puts it back.
const wide = (w, keep) => {
  const v = w && Math.round(Math.min(Math.max(w, 190), 520, Math.max(innerWidth - 440, 190)));
  if (v) document.documentElement.style.setProperty('--rail', v + 'px'); else document.documentElement.style.removeProperty('--rail');
  $('edge').setAttribute('aria-valuenow', v || 236); if (keep) try { if (v) localStorage.rail = v; else localStorage.removeItem('rail'); } catch {}
};
const widthNow = () => $('rail').getBoundingClientRect().width, kept = () => { try { return Number(localStorage.rail) || 0; } catch { return 0; } };
$('edge').onpointerdown = (e) => { if (e.button) return; e.preventDefault(); $('edge').setPointerCapture(e.pointerId); document.body.classList.add('sizing'); };
$('edge').onpointermove = (e) => { if (document.body.classList.contains('sizing')) wide(e.clientX); };
$('edge').onpointerup = $('edge').onpointercancel = () => { if (document.body.classList.contains('sizing')) { document.body.classList.remove('sizing'); wide(widthNow(), true); } };
$('edge').ondblclick = () => wide(0, true);
$('edge').onkeydown = (e) => { const d = { ArrowLeft: -16, ArrowRight: 16 }[e.key]; if (d) { e.preventDefault(); wide(widthNow() + d, true); } };
addEventListener('resize', () => wide(kept())); wide(kept());
let findT; $('find').oninput = () => { clearTimeout(findT); findT = setTimeout(chats, 150); };
document.addEventListener('click', (e) => {
  const all = e.target.closest('[data-all]'); if (all) { const on = all.closest('.code').classList.toggle('all'); all.textContent = on ? 'Show less' : `Show all ${all.dataset.all} lines`; }
  if (e.target.isConnected && !e.target.closest('#menu,#plus,#place,#model,#level,#state,#more,#text')) menu(null);
  if (!e.target.closest('#meter,#room')) $('meter').hidden = true;
  if (S.holding && e.target.isConnected && document.querySelector('.act') && !e.target.closest('.act,.more')) { S.holding = false; side(); }
  const c = e.target.closest('[data-copy]'); if (c) navigator.clipboard.writeText(c.closest('.code').querySelector('code').textContent).then(() => { c.textContent = 'Copied'; setTimeout(() => { c.textContent = 'Copy code'; }, 1500); });
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (document.querySelector('.act')) { S.holding = false; side(); } else if (!$('menu').hidden) menu(null); else if (!$('meter').hidden) $('meter').hidden = true; else if (S.back) unchange(); else if (!$('view').hidden) hide(); else if (F.ask) { F.ask = null; tree(); } else if (F.view) { F.view = null; tree(); } else if (!roomy.matches && filesOn()) files(false); else if (!roomy.matches && document.body.classList.contains('tele')) telemetry(false); } });
document.addEventListener('paste', (e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); return addFiles(f); }
  const t = e.clipboardData.getData('text/plain'); if (e.target !== $('text') || t.length < 3000 || !pref('pasteFile')) return;
  e.preventDefault(); api('paste', { text: t }).then((p) => { S.pastes.push(p); tray(); frame_state(); }).catch((x) => { toast(x.message); document.execCommand('insertText', false, t); }); });
const dragging = (e) => e.dataTransfer?.types.includes('Files');
document.addEventListener('dragover', (e) => { if (dragging(e)) { e.preventDefault(); $('drop').hidden = false; } });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('drop').hidden = true; });
document.addEventListener('drop', (e) => { if (dragging(e)) { e.preventDefault(); $('drop').hidden = true; addFiles([...e.dataTransfer.files]); } });

const extras = () => api('commands').then((r) => { if (r.commands) S.more = r.commands.filter((c) => !COMMANDS.some(([n]) => n === c.name)); }).catch(() => {});
/** Runs once this device is let in, and again after every unlock. */
async function begin_app() {
  if (small.matches) document.body.classList.add('shut');
  pc('checking'); connect();
  try {
    const s = await api('start');
    Object.assign(S, { chats: s.chats, settings: s.settings, models: s.models, model: s.model, level: s.level, places: s.places, awake: s.awake, waiting: s.waiting, pi: s.pi, voice: s.voice, host: s.host || 'pc' });
    // Only when the PC can listen. The Mac app also has to be allowed the microphone: one that is sets vantaMic, and an older one would be closed by macOS for asking.
    $('mic').hidden = !s.voice || !(navigator.mediaDevices?.getUserMedia && window.MediaRecorder) || (!!window.webkit?.messageHandlers?.mac && !window.vantaMic);
    tint(); pc(s.pc.state);
    const h = new Date().getHours(); $('hello').textContent = ['Good morning', 'Good afternoon', 'Good evening'][h < 12 ? 0 : h < 18 ? 1 : 2] + (s.name ? ', ' + s.name : '');
    side(); extras(); api('later').then((r) => { S.later = r.jobs.filter((j) => j.state === 'waiting' || j.state === 'making').length; pill(); }).catch(() => {});
    $('toChat').setAttribute('aria-current', String(!$('talk').hidden));
    let kept_ = null; try { kept_ = localStorage.tele; } catch {} telemetry(roomy.matches && kept_ !== '0'); look_at_pc();
    if (location.hash.length > 1) await open(location.hash.slice(1)); else { S.place = S.settings.place || S.host; frame_state(); if (!touch.matches) $('text').focus(); }
    if (s.waiting) toast('A new device wants to use Vanta. Check Settings.');
  } catch (e) { toast(e.message); }
}
/** Takes everything private off the page. What was typed stays in the box. */
function clear_app() { files(false); feed?.close(); feed = null; hide(); Object.assign(S, { chat: null, items: [], chats: [], busy: false, queue: [], next: [] }); nodes.clear(); $('list').replaceChildren(); $('chats').replaceChildren(); $('lib').querySelector('.grid').replaceChildren(); $('set').replaceChildren(); $('extBox').replaceChildren(); page('talk'); }
tint(); gate();
