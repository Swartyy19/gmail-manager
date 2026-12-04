// Outils partagés : construction DOM sécurisée, API, formats, icônes, notifications, modales, tâches.
// Toute donnée issue d'un e-mail est insérée via textContent (jamais innerHTML) : aucune injection possible.

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else if (key in el && typeof value !== 'string') el[key] = value;
      else el.setAttribute(key, value === true ? '' : value);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(el, ...children) { el.replaceChildren(); append(el, children); return el; }

// ---------- Icônes (traits 24×24) ----------
const P = {
  phone: ['M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', 'M11 18h2'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  dashboard: ['M3 3h7v9H3z', 'M14 3h7v5h-7z', 'M14 12h7v9h-7z', 'M3 16h7v5H3z'],
  mail: ['M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'm22 7-10 6L2 7'],
  users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
  newspaper: ['M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2', 'M18 14h-8', 'M15 18h-5', 'M10 6h8v4h-8z'],
  sparkles: ['M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.13-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.13a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.13 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.13a.5.5 0 0 1-.96 0z', 'M20 3v4', 'M22 5h-4'],
  zap: ['M13 2 3 14h9l-1 8 10-12h-9l1-8z'],
  history: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5', 'M12 7v5l4 2'],
  user: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  sliders: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'],
  refresh: ['M21 12a9 9 0 0 1-15.5 6.2L3 16', 'M3 21v-5h5', 'M3 12a9 9 0 0 1 15.5-6.2L21 8', 'M21 3v5h-5'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'm21 21-4.3-4.3'],
  archive: ['M2 3h20v5H2z', 'M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8', 'M10 12h4'],
  trash: ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M10 11v6', 'M14 11v6'],
  mailOpen: ['M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z', 'm22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10'],
  tag: ['M12.59 2.59A2 2 0 0 0 11.17 2H4a2 2 0 0 0-2 2v7.17a2 2 0 0 0 .59 1.42l8.7 8.7a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42z', 'M7.5 7.5h.01'],
  filter: ['M22 3H2l8 9.46V19l4 2v-8.54L22 3z'],
  shield: ['M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z'],
  shieldCheck: ['M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z', 'm9 12 2 2 4-4'],
  star: ['M11.5 2.3a.6.6 0 0 1 1 0l2.6 5.3 5.9.9a.6.6 0 0 1 .3 1l-4.3 4.1 1 5.9a.6.6 0 0 1-.8.6L12 17.3l-5.3 2.8a.6.6 0 0 1-.8-.6l1-5.9-4.3-4.1a.6.6 0 0 1 .3-1l5.9-.9z'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  check: ['M20 6 9 17l-5-5'],
  chevronDown: ['m6 9 6 6 6-6'],
  chevronLeft: ['m15 18-6-6 6-6'],
  chevronRight: ['m9 18 6-6-6-6'],
  plus: ['M12 5v14', 'M5 12h14'],
  external: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  eye: ['M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  play: ['m6 3 14 9-14 9z'],
  alert: ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3z', 'M12 9v4', 'M12 17h.01'],
  info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-4', 'M12 8h.01'],
  ban: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'm4.9 4.9 14.2 14.2'],
  clip: ['m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48'],
  inbox: ['M22 12h-6l-2 3h-4l-2-3H2', 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z'],
  userMinus: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M22 11h-6'],
  send: ['m22 2-7 20-4-9-9-4z', 'M22 2 11 13'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
  copy: ['M8 8h12v12H8z', 'M4 16V4h12'],
  flask: ['M10 2v7.31', 'M14 9.3V2', 'M8.5 2h7', 'M14 9.3a6.5 6.5 0 1 1-4 0', 'M5.52 16h12.96'],
  logout: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 17 5-5-5-5', 'M21 12H9'],
  key: ['M15.5 7.5 19 4', 'm21 2-9.6 9.6', 'M7.5 21a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z'],
  link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
  bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
  copyDup: ['M8 4h10a2 2 0 0 1 2 2v10', 'M4 8h10a2 2 0 0 1 2 2v10H6a2 2 0 0 1-2-2z'],
  hdd: ['M22 12H2', 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z', 'M6 16h.01', 'M10 16h.01'],
  clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2'],
  weight: ['M12 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M6.5 8a2 2 0 0 0-1.9 1.46L2.1 18.5A2 2 0 0 0 4 21h16a2 2 0 0 0 1.93-2.54L19.4 9.5A2 2 0 0 0 17.48 8z'],
  megaphone: ['m3 11 18-5v12L3 14v-3z', 'M11.6 16.8a3 3 0 1 1-5.8-1.6'],
  eyeOff: ['M9.88 9.88a3 3 0 1 0 4.24 4.24', 'M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68', 'M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61', 'm2 2 20 20'],
  upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm17 8-5-5-5 5', 'M12 3v12'],
  more: ['M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z', 'M19 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z', 'M5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z'],
};

export function icon(name, cls = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `i ${cls}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  for (const d of P[name] || P.info) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

// ---------- API ----------
// Trois modes :
// - PC : jeton de session propre à l'onglet (sessionStorage), serveur Python local ;
// - téléphone via Tailscale : clé d'appareil durable (localStorage), même serveur sur le PC ;
// - autonome (iPhone) : aucun serveur, le moteur local (js/standalone/) répond aux mêmes appels.
const engine = globalThis.GM_ENGINE || null;
export const isStandalone = Boolean(engine);
export const isRemote = !isStandalone && !['127.0.0.1', 'localhost'].includes(location.hostname);
// Les liens (Gmail, désabonnement) s'ouvrent sur l'appareil par un geste de l'utilisateur, jamais automatiquement.
export const linksOnDevice = isRemote || isStandalone;
let token = '';
if (!isStandalone) {
  const store = isRemote ? localStorage : sessionStorage;
  token = store.getItem('gm-token') || '';
  const hashToken = location.hash.match(/token=([\w-]+)/);
  if (hashToken) {
    token = hashToken[1];
    store.setItem('gm-token', token);
    history.replaceState(null, '', location.pathname + '#/tableau-de-bord');
  }
}

export class ApiError extends Error {}

function cleanQuery(query) {
  const result = {};
  for (const [k, v] of Object.entries(query || {})) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    result[k] = v;
  }
  return result;
}

export async function api(path, { method = 'GET', body, query } = {}) {
  if (engine) {
    try { return await engine.request(method, path, cleanQuery(query), body); }
    catch (error) { throw new ApiError(error.message || 'Erreur de l’application.'); }
  }
  let url = path;
  if (query) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(cleanQuery(query))) {
      if (Array.isArray(v)) v.forEach(item => params.append(k, item)); else params.set(k, v);
    }
    const qs = params.toString();
    if (qs) url += '?' + qs;
  }
  let response;
  try {
    response = await fetch(url, {
      method, headers: { 'X-GM-Token': token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Application injoignable : elle a peut-être été fermée. Relancez Gmail Manager.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(data.error || `Erreur ${response.status}`);
  return data;
}

// ---------- Formats ----------
const nf = new Intl.NumberFormat('fr-FR');
export const num = v => (v === null || v === undefined ? '—' : nf.format(v));
export function bytes(v) {
  if (!v) return '0 o';
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1).replace('.', ',')} ${units[i]}`;
}
const dfShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const dfYear = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const dfFull = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short' });
const dfTime = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
export function date(ms) {
  if (!ms) return '—';
  const d = new Date(ms), now = new Date();
  if (d.toDateString() === now.toDateString()) return dfTime.format(d);
  return d.getFullYear() === now.getFullYear() ? dfShort.format(d) : dfYear.format(d);
}
export const fullDate = ms => (ms ? dfFull.format(new Date(ms)) : '—');
export function ago(seconds) {
  if (!seconds) return 'jamais';
  const diff = Date.now() / 1000 - seconds;
  if (diff < 60) return "à l'instant";
  if (diff < 3600) return `il y a ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `il y a ${Math.floor(diff / 3600)} h`;
  const days = Math.floor(diff / 86400);
  return days < 30 ? `il y a ${days} j` : `le ${dfYear.format(new Date(seconds * 1000))}`;
}
export const plural = (n, one, many) => `${num(n)} ${n > 1 ? many : one}`;
export const initials = text => (text || '?').replace(/[^\p{L}\p{N}]/gu, ' ').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('') || '?';

export const CATEGORIES = {
  CATEGORY_PERSONAL: { name: 'Principale', color: 'var(--s1)' },
  CATEGORY_SOCIAL: { name: 'Réseaux sociaux', color: 'var(--s2)' },
  CATEGORY_PROMOTIONS: { name: 'Promotions', color: 'var(--s3)' },
  CATEGORY_UPDATES: { name: 'Notifications', color: 'var(--s4)' },
  CATEGORY_FORUMS: { name: 'Forums', color: 'var(--s5)' },
};
export function categoryTag(key) {
  const c = CATEGORIES[key];
  if (!c) return h('span', { class: 'faint' }, '—');
  return h('span', { class: 'cat' }, h('i', { style: { background: c.color } }), c.name);
}

// ---------- Notifications ----------
export function toast(message, kind = 'good', duration = 4200, action = null) {
  const names = { good: 'check', bad: 'alert', warn: 'alert', info: 'info' };
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, icon(names[kind] || 'info'), h('span', null, message),
    action ? h('button', { class: 'btn sm', onclick: () => { el.remove(); action.onClick(); } }, action.label) : null);
  document.getElementById('toasts').append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, duration);
}

export function handleError(error) {
  toast(error.message || String(error), 'bad', 6500);
}

// ---------- Modales ----------
export function modal({ title, text, iconName = 'info', tone = '', body, actions, wide = false, onClose }) {
  const root = document.getElementById('modal-root');
  const overlay = h('div', { class: 'overlay modal-overlay' });
  const close = value => {
    overlay.remove(); box.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.(value);
  };
  const onKey = e => { if (e.key === 'Escape') close(null); };
  const foot = h('div', { class: 'modal-foot' });
  const box = h('div', { class: `modal ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'modal-head' }, h('div', { class: `ico ${tone}` }, icon(iconName)),
      h('div', { class: 'grow' }, h('h2', null, title), text ? h('p', null, text) : null),
      h('button', { class: 'btn ghost sm icon', 'aria-label': 'Fermer', onclick: () => close(null) }, icon('x'))),
    body ? h('div', { class: 'modal-body' }, body) : null, foot);
  for (const action of actions || []) {
    const btn = h('button', { class: `btn ${action.kind || ''}` }, action.icon ? icon(action.icon) : null, action.label);
    btn.addEventListener('click', async () => {
      if (action.onClick) {
        btn.disabled = true;
        try {
          const keep = await action.onClick();
          if (keep === false) { btn.disabled = false; return; }
        } catch (error) { handleError(error); btn.disabled = false; return; }
      }
      close(action.value ?? true);
    });
    foot.append(btn);
  }
  overlay.addEventListener('click', () => close(null));
  document.addEventListener('keydown', onKey);
  root.append(overlay, box);
  setTimeout(() => (foot.querySelector('.primary, .danger') || foot.lastChild)?.focus(), 30);
  return { close, box };
}

// Lien à ouvrir par l'utilisateur lui-même (téléphone) : un vrai lien touché, jamais une ouverture automatique.
export function openLinkDialog({ title, text, url, label = 'Ouvrir' }) {
  let handle;
  const link = h('a', { class: 'btn primary', href: url, target: '_blank', rel: 'noopener noreferrer',
    onclick: () => setTimeout(() => handle.close(true), 50) }, icon('external'), label);
  let host = '';
  try { host = new URL(url).hostname; } catch { /* adresse affichée telle quelle */ }
  handle = modal({ title, text, iconName: 'external', tone: 'warn',
    body: h('div', { class: 'stack', style: { gap: '10px' } }, h('div', { class: 'faint' }, 'Destination : ', h('span', { class: 'mono' }, host || url)), link),
    actions: [{ label: 'Fermer' }] });
  return handle;
}

export function confirmDialog({ title, text, confirmLabel = 'Confirmer', tone = '', iconName, body, danger = false }) {
  return new Promise(resolve => {
    modal({
      title, text, body, tone: danger ? 'danger' : tone, iconName: iconName || (danger ? 'alert' : 'info'),
      onClose: value => resolve(Boolean(value)),
      actions: [
        { label: 'Annuler', kind: 'ghost', value: false },
        { label: confirmLabel, kind: danger ? 'danger' : 'primary', value: true },
      ],
    });
  });
}

export function promptDialog({ title, text, label, placeholder = '', value = '', confirmLabel = 'Valider' }) {
  return new Promise(resolve => {
    const input = h('input', { class: 'input', placeholder, value });
    const m = modal({
      title, text, iconName: 'tag', body: h('label', { class: 'field' }, h('span', null, label), input),
      onClose: v => resolve(v ? input.value.trim() : null),
      actions: [{ label: 'Annuler', kind: 'ghost', value: false }, { label: confirmLabel, kind: 'primary', value: true }],
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { m.close(true); } });
    setTimeout(() => input.focus(), 40);
  });
}

// ---------- Tiroir latéral ----------
export function drawer({ title, subtitle, body, foot, onClose }) {
  const root = document.getElementById('drawer-root');
  const overlay = h('div', { class: 'overlay' });
  const close = () => { overlay.remove(); panel.remove(); document.removeEventListener('keydown', onKey); onClose?.(); };
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('.modal')) close(); };
  const panel = h('aside', { class: 'drawer', role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'drawer-head' },
      h('div', { class: 'grow', style: { minWidth: 0 } }, h('h2', null, title), subtitle ? h('div', { class: 'muted', style: { fontSize: '12.5px', marginTop: '4px' } }, subtitle) : null),
      h('button', { class: 'btn ghost icon', 'aria-label': 'Fermer', onclick: close }, icon('x'))),
    h('div', { class: 'drawer-body' }, body), h('div', { class: 'drawer-foot' }, foot || null));
  overlay.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  root.replaceChildren(overlay, panel);
  return { close, panel, body: panel.querySelector('.drawer-body'), foot: panel.querySelector('.drawer-foot') };
}

// ---------- Menu contextuel ----------
export function menu(anchor, items) {
  document.querySelectorAll('.menu').forEach(m => m.remove());
  const el = h('div', { class: 'menu', role: 'menu' });
  for (const item of items) {
    if (item === '-') { el.append(h('hr')); continue; }
    if (item.label && !item.onClick) { el.append(h('div', { class: 'menu-label' }, item.label)); continue; }
    el.append(h('button', { role: 'menuitem', onclick: () => { el.remove(); item.onClick(); } },
      item.icon ? icon(item.icon) : null, item.text));
  }
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth, hgt = el.offsetHeight;
  el.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
  el.style.top = `${r.bottom + hgt + 6 > window.innerHeight ? Math.max(8, r.top - hgt - 6) : r.bottom + 6}px`;
  setTimeout(() => document.addEventListener('click', function off(e) {
    if (!el.contains(e.target)) { el.remove(); document.removeEventListener('click', off); }
  }), 0);
}

// ---------- Suivi des tâches de fond ----------
const watchers = new Map();
export function trackJob(job, { onDone, quiet = false } = {}) {
  return new Promise(resolve => {
    const box = document.getElementById('jobs');
    const bar = h('i', { style: { width: '0%' } });
    const progress = h('div', { class: 'progress indeterminate' }, bar);
    const message = h('div', { class: 'jm' }, job.message || '');
    const cancel = h('button', { class: 'btn ghost sm icon', title: 'Interrompre', 'aria-label': 'Interrompre',
      onclick: () => api(`/api/jobs/${job.id}/cancel`, { method: 'POST' }).catch(handleError) }, icon('x'));
    const card = h('div', { class: 'job' }, h('div', { class: 'jt' }, h('span', { class: 'dot busy' }),
      h('span', { class: 'grow' }, job.title), cancel), message, progress);
    if (!quiet) box.append(card);
    const finish = data => {
      clearInterval(timer); watchers.delete(job.id); card.remove();
      if (data.status === 'done') onDone?.(data.result);
      else if (data.status === 'error') toast(data.error || 'Échec de l’opération.', 'bad', 8000);
      else if (data.status === 'cancelled') toast('Opération interrompue.', 'warn');
      resolve(data);
      document.dispatchEvent(new CustomEvent('gm:job-finished', { detail: data }));
    };
    const timer = setInterval(async () => {
      try {
        const data = await api(`/api/jobs/${job.id}`);
        message.textContent = data.message || '';
        if (data.progress !== null && data.progress !== undefined) {
          progress.classList.remove('indeterminate');
          bar.style.width = `${Math.round(data.progress * 100)}%`;
        } else progress.classList.add('indeterminate');
        if (data.status !== 'running') finish(data);
      } catch (error) { clearInterval(timer); card.remove(); resolve({ status: 'error' }); }
    }, 700);
    watchers.set(job.id, timer);
  });
}
export const isTracked = id => watchers.has(id);

export function debounce(fn, delay = 250) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), delay); };
}

export function emptyState(iconName, title, text, action) {
  return h('div', { class: 'empty' }, h('div', { class: 'art' }, icon(iconName)), h('h3', null, title),
    h('p', null, text), action || null);
}

export function loading(lines = 4) {
  return h('div', { class: 'stack', style: { gap: '12px' } },
    ...Array.from({ length: lines }, (_, i) => h('div', { class: 'skeleton', style: { height: i === 0 ? '120px' : '44px' } })));
}

export function download(filename, text, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
