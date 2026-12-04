// Graphiques SVG légers et interactifs (aucune bibliothèque externe).
import { h, num } from './core.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
export const monthLabel = (key, long = false) => {
  const [y, m] = key.split('-').map(Number);
  return long ? `${MONTHS[m - 1]} ${y}` : MONTHS[m - 1];
};

function niceMax(v) {
  if (v <= 5) return 5;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map(f => f * p).find(c => c >= v);
}

// Courbe d'aire mensuelle avec réticule et infobulle.
export function areaChart(data, { height = 240, color = '#8b7bff', label = 'Messages reçus', secondary = 'unread',
  secondaryLabel = 'dont non lus' } = {}) {
  const wrap = h('div', { class: 'chart' });
  const tip = h('div', { class: 'chart-tip' });
  wrap.append(tip);
  const draw = () => {
    wrap.querySelector('svg')?.remove();
    const width = Math.max(320, wrap.clientWidth || 640);
    const pad = { l: 40, r: 12, t: 12, b: 26 };
    const iw = width - pad.l - pad.r, ih = height - pad.t - pad.b;
    const max = niceMax(Math.max(1, ...data.map(d => d.received)));
    const x = i => pad.l + (data.length === 1 ? iw / 2 : (i * iw) / (data.length - 1));
    const y = v => pad.t + ih - (v / max) * ih;
    const svg = s('svg', { viewBox: `0 0 ${width} ${height}`, height, role: 'img', 'aria-label': label });
    const defs = s('defs');
    const grad = s('linearGradient', { id: 'areaGrad', x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.append(s('stop', { offset: '0', 'stop-color': color, 'stop-opacity': '0.32' }),
      s('stop', { offset: '1', 'stop-color': color, 'stop-opacity': '0' }));
    defs.append(grad);
    svg.append(defs);
    for (let k = 0; k <= 4; k++) {
      const v = (max / 4) * k;
      svg.append(s('line', { class: 'grid-line', x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v) }));
      const t = s('text', { class: 'axis-label', x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end' });
      t.textContent = num(Math.round(v));
      svg.append(t);
    }
    const step = Math.ceil(data.length / Math.max(2, Math.floor(iw / 58)));
    data.forEach((d, i) => {
      if (i % step && i !== data.length - 1) return;
      const t = s('text', { class: 'axis-label', x: x(i), y: height - 6, 'text-anchor': 'middle' });
      t.textContent = d.month.endsWith('-01') || i === 0 ? `${monthLabel(d.month)} ${d.month.slice(2, 4)}` : monthLabel(d.month);
      svg.append(t);
    });
    const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.received).toFixed(1)}`).join('');
    svg.append(s('path', { d: `${line}L${x(data.length - 1)},${y(0)}L${x(0)},${y(0)}Z`, fill: 'url(#areaGrad)' }));
    svg.append(s('path', { d: line, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    if (secondary) {
      const sec = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[secondary]).toFixed(1)}`).join('');
      svg.append(s('path', { d: sec, fill: 'none', stroke: '#3fc8e8', 'stroke-width': 1.5, 'stroke-dasharray': '4 4', opacity: 0.8 }));
    }
    const cross = s('line', { x1: 0, x2: 0, y1: pad.t, y2: pad.t + ih, stroke: 'rgba(255,255,255,0.25)', 'stroke-width': 1, opacity: 0 });
    const dot = s('circle', { r: 5, fill: color, stroke: '#151924', 'stroke-width': 2, opacity: 0 });
    svg.append(cross, dot);
    const hit = s('rect', { x: pad.l, y: pad.t, width: iw, height: ih, fill: 'transparent' });
    hit.addEventListener('mousemove', e => {
      const box = svg.getBoundingClientRect();
      const px = ((e.clientX - box.left) / box.width) * width;
      const i = Math.max(0, Math.min(data.length - 1, Math.round(((px - pad.l) / iw) * (data.length - 1))));
      const d = data[i];
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('opacity', 1);
      dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(d.received)); dot.setAttribute('opacity', 1);
      tip.replaceChildren(h('b', null, monthLabel(d.month, true)),
        h('div', { class: 'k' }, h('i', { style: { background: color } }), `${num(d.received)} ${label.toLowerCase()}`),
        secondary ? h('div', { class: 'k' }, h('i', { style: { background: '#3fc8e8' } }), `${num(d[secondary])} ${secondaryLabel}`) : null);
      tip.style.left = `${(x(i) / width) * box.width}px`;
      tip.style.top = `${(y(d.received) / height) * box.height}px`;
      tip.classList.add('on');
    });
    hit.addEventListener('mouseleave', () => { tip.classList.remove('on'); cross.setAttribute('opacity', 0); dot.setAttribute('opacity', 0); });
    svg.append(hit);
    wrap.prepend(svg);
  };
  const observer = new ResizeObserver(() => draw());
  observer.observe(wrap);
  requestAnimationFrame(draw);
  return wrap;
}

// Anneau de répartition avec légende interactive (identité jamais portée par la seule couleur).
export function donut(segments, { size = 170, centerLabel = 'messages', onClick } = {}) {
  const total = segments.reduce((a, b) => a + b.value, 0) || 1;
  const wrap = h('div', { class: 'donut-wrap' });
  const chart = h('div', { class: 'chart', style: { width: `${size}px`, height: `${size}px` } });
  const svg = s('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: 'img', 'aria-label': 'Répartition' });
  const r = size / 2 - 12, c = size / 2, stroke = 20;
  const circ = 2 * Math.PI * r;
  svg.append(s('circle', { cx: c, cy: c, r, fill: 'none', stroke: 'rgba(255,255,255,0.05)', 'stroke-width': stroke }));
  let offset = 0;
  const center = h('div', { class: 'donut-center' }, h('div', null, h('b', null, num(total)), h('span', null, centerLabel)));
  const legend = h('div', { class: 'legend' });
  const arcs = [];
  segments.forEach((seg, i) => {
    const frac = seg.value / total;
    const gap = segments.filter(x => x.value).length > 1 ? 2.5 : 0;
    const len = Math.max(0, frac * circ - gap);
    const arc = s('circle', { cx: c, cy: c, r, fill: 'none', stroke: seg.color, 'stroke-width': stroke,
      'stroke-dasharray': `${len} ${circ - len}`, 'stroke-dashoffset': -offset, transform: `rotate(-90 ${c} ${c})`,
      style: 'transition: stroke-width .2s, opacity .2s; cursor: pointer' });
    offset += frac * circ;
    arcs.push(arc);
    svg.append(arc);
    const item = h('div', { class: 'legend-item', onclick: () => onClick?.(seg) , style: onClick ? { cursor: 'pointer' } : {} },
      h('i', { style: { background: seg.color } }), h('span', null, seg.label), h('span', { class: 'v' }, num(seg.value)),
      h('span', { class: 'p' }, `${Math.round(frac * 100)} %`));
    const focus = on => {
      arcs.forEach((a, j) => { a.style.opacity = on && j !== i ? 0.3 : 1; a.setAttribute('stroke-width', on && j === i ? stroke + 4 : stroke); });
      item.classList.toggle('hl', on);
      center.firstChild.replaceChildren(h('b', null, num(on ? seg.value : total)), h('span', null, on ? seg.label : centerLabel));
    };
    item.addEventListener('mouseenter', () => focus(true));
    item.addEventListener('mouseleave', () => focus(false));
    arc.addEventListener('mouseenter', () => focus(true));
    arc.addEventListener('mouseleave', () => focus(false));
    arc.addEventListener('click', () => onClick?.(seg));
    legend.append(item);
  });
  chart.append(svg, center);
  wrap.append(chart, legend);
  return wrap;
}

// Mini-courbe pour les indicateurs.
export function sparkline(values, { width = 92, height = 34, color = '#8b7bff' } = {}) {
  const max = Math.max(1, ...values);
  const svg = s('svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'spark', 'aria-hidden': 'true' });
  if (values.length < 2) return svg;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * width, height - 3 - (v / max) * (height - 6)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  svg.append(s('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.85 }));
  return svg;
}

// Barres horizontales classées (une seule série : couleur unique, valeur en texte).
export function barList(items, { onClick, format = num, color = 'var(--s1)' } = {}) {
  const max = Math.max(1, ...items.map(i => i.value));
  return h('div', { class: 'bars' }, items.map(item => h('div', {
    class: 'bar-row', title: item.title || item.label, onclick: () => onClick?.(item),
  }, h('span', { class: 'nm' }, item.label),
  h('div', { class: 'track' }, h('div', { class: 'fill', style: { width: `${(item.value / max) * 100}%`, background: color } })),
  h('span', { class: 'v' }, format(item.value)))));
}
