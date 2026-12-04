// Nettoyage intelligent : catégories explicables, prévisualisation obligatoire, exclusions individuelles.
import { h, clear, icon, api, num, bytes, date, emptyState, loading, handleError, drawer, plural } from '../core.js';
import { runAction, openMessage } from '../ops.js';
import { GROUP_ICONS } from './dashboard.js';

export async function render(root, app, alive) {
  root.append(loading(4));
  const view = await api('/api/cleanup');
  if (!alive()) return;
  clear(root);
  if (!view.indexed) {
    root.append(h('div', { class: 'card' }, emptyState('sparkles', 'Index vide', 'Synchronisez votre compte pour obtenir des recommandations.')));
    return;
  }
  const groups = view.groups;

  root.append(h('div', { class: 'grid two' },
    h('div', { class: 'card kpi hero' },
      h('div', { class: 'label' }, h('span', { class: 'ico' }, icon('sparkles')), 'Recommandations'),
      h('div', { class: 'value' }, num(view.safe.count), h('small', null, `messages en recommandation sûre · ${bytes(view.safe.size)}`)),
      h('div', { class: 'sub' }, `${num(view.review.count)} autres messages sont à examiner. Les catégories se recoupent : un même message peut figurer dans plusieurs d’entre elles. Rien n’est modifié sans votre validation, après prévisualisation.`)),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, `${num(view.protected)} messages protégés`), h('span', { class: 'hint' }, 'jamais proposés au nettoyage')),
      h('div', { class: 'row wrap' }, view.protected_reasons.slice(0, 8).map(([reason, count]) => h('span', { class: 'badge good' }, icon('shield'), `${reason} · ${num(count)}`))),
      h('div', { class: 'faint', style: { fontSize: '12px', marginTop: '12px' } }, 'Modifiez les termes et protections dans Paramètres, ou ajoutez des expéditeurs « à conserver ».'))));

  root.append(h('div', { class: 'grid three section' }, groups.map(g => h('div', { class: `card clean-card ${g.count ? '' : 'zero'}` },
    h('div', { class: 'row' }, h('div', { class: 'ico' }, icon(GROUP_ICONS[g.key] || 'sparkles')), h('span', { class: 'grow' }),
      h('span', { class: `badge ${g.level === 'safe' ? 'good' : 'warn'}` }, g.level === 'safe' ? 'Sûr' : 'À examiner')),
    h('h3', null, g.title), h('p', null, g.description),
    h('div', { class: 'figures' }, h('b', null, num(g.count)), h('span', { class: 'muted' }, `messages · ${bytes(g.size)}`)),
    h('div', { class: 'who' }, g.top_senders.length ? `Principalement : ${g.top_senders.map(s => s.email).join(', ')}` : ' '),
    h('button', { class: `btn ${g.count ? 'primary' : ''}`, disabled: !g.count, onclick: () => review(app, g, () => app.rerender()) },
      icon('eye'), 'Examiner et nettoyer')))));

  if (app.params.groupe) {
    const g = groups.find(x => x.key === app.params.groupe);
    if (g?.count) review(app, g, () => app.rerender());
  }
}

function review(app, group, onDone) {
  const excluded = new Set();
  let page = 1, data = null;
  const size = 100;
  const holder = h('div');
  const pagerEl = h('div', { class: 'pager' });
  const summary = h('span', { class: 'grow muted' });
  const kindSelect = h('select', { class: 'input', style: { width: '210px' } },
    h('option', { value: 'trash', selected: group.action === 'trash' }, 'Mettre à la corbeille'),
    h('option', { value: 'archive', selected: group.action === 'archive' }, 'Archiver'));
  const go = h('button', { class: 'btn primary' }, icon('check'), 'Appliquer');
  const d = drawer({
    title: group.title, subtitle: `${group.description} Décochez les messages à conserver.`,
    body: h('div', null, group.level === 'review' ? h('div', { class: 'notice warn', style: { marginBottom: '14px' } }, icon('alert'),
      'Catégorie « à examiner » : vérifiez chaque message avant d’agir. L’archivage est proposé par défaut.') : null, holder, pagerEl),
    foot: [summary, kindSelect, go],
  });

  const updateSummary = () => {
    const n = group.count - excluded.size;
    summary.textContent = `${plural(n, 'message retenu', 'messages retenus')} sur ${num(group.count)}${excluded.size ? ` · ${num(excluded.size)} exclu(s)` : ''}`;
    go.disabled = n <= 0;
  };

  async function load() {
    holder.style.opacity = '0.5';
    try { data = await api('/api/messages', { query: { group: group.key, box: 'all', page, size, sort: 'date', dir: 'desc' } }); }
    catch (error) { handleError(error); return; }
    holder.style.opacity = '';
    group.count = data.total;
    draw();
  }

  function draw() {
    const all = h('input', { type: 'checkbox', 'aria-label': 'Tout inclure sur la page' });
    const sync = () => {
      const kept = data.rows.filter(r => !excluded.has(r.id)).length;
      all.checked = kept === data.rows.length; all.indeterminate = kept > 0 && kept < data.rows.length;
      updateSummary();
    };
    all.addEventListener('change', () => { data.rows.forEach(r => (all.checked ? excluded.delete(r.id) : excluded.add(r.id))); draw(); });
    clear(holder, h('div', { class: 'table-wrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', { class: 'cb' }, all), h('th', null, 'Expéditeur'), h('th', null, 'Objet et justification'),
        h('th', { class: 'num' }, 'Taille'), h('th', { class: 'right' }, 'Date'))),
      h('tbody', null, data.rows.map(r => h('tr', { class: `clickable ${excluded.has(r.id) ? '' : 'selected'}`, onclick: () => openMessage(app, r.id) },
        h('td', { class: 'cb' }, h('input', { type: 'checkbox', checked: !excluded.has(r.id), onclick: e => e.stopPropagation(),
          onchange: e => { e.target.checked ? excluded.delete(r.id) : excluded.add(r.id); e.target.closest('tr').classList.toggle('selected', e.target.checked); sync(); } })),
        h('td', null, h('div', { class: 'who', title: r.email }, r.sender)),
        h('td', { class: 'subject-cell' }, h('div', { class: 'subj' }, r.subject),
          h('div', { class: 'snip', style: { color: 'var(--accent)' } }, '→ ', r.reason)),
        h('td', { class: 'num muted' }, bytes(r.size)), h('td', { class: 'date right' }, date(r.date))))))));
    const pages = Math.max(1, Math.ceil(data.total / size));
    clear(pagerEl, h('span', null, `${num(data.total)} message(s) · ${bytes(data.total_size)}`), h('span', { class: 'grow' }),
      h('button', { class: 'btn sm icon', disabled: page <= 1, 'aria-label': 'Page précédente', onclick: () => { page--; load(); } }, icon('chevronLeft')),
      h('span', null, `Page ${page} / ${pages}`),
      h('button', { class: 'btn sm icon', disabled: page >= pages, 'aria-label': 'Page suivante', onclick: () => { page++; load(); } }, icon('chevronRight')));
    sync();
  }

  go.addEventListener('click', async () => {
    const count = group.count - excluded.size;
    const result = await runAction(app, kindSelect.value, { group: group.key, exclude: [...excluded] },
      { count, size: Math.max(0, data.total_size - data.rows.filter(r => excluded.has(r.id)).reduce((a, r) => a + r.size, 0)),
        origin: group.title });
    if (result?.status === 'done') { d.close(); onDone(); }
  });
  load();
}
