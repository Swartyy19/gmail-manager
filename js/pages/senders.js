// Expéditeurs : volumes, fréquence, non lus, stockage, désabonnement et listes (conserver / surveiller / bloquer).
import { h, clear, icon, api, num, bytes, date, debounce, emptyState, loading, handleError, toast, modal, plural, initials, menu } from '../core.js';
import { runAction, filterDialog, requireRole, previewTarget } from '../ops.js';

export const LISTS = {
  keep: { label: 'À conserver', badge: 'good', icon: 'shieldCheck' },
  watch: { label: 'À surveiller', badge: 'warn', icon: 'eye' },
  block: { label: 'À bloquer', badge: 'bad', icon: 'ban' },
};
export const METHOD_BADGE = {
  'one-click': ['good', 'Automatique'], mailto: ['good', 'Automatique (e-mail)'], 'one-click-unverified': ['warn', 'Manuel'],
  web: ['warn', 'Manuel'], 'web-insecure': ['warn', 'Manuel'], 'mailto-unverified': ['warn', 'Manuel'], spam: ['bad', 'Spam probable'], none: ['', '—'],
};

export async function render(root, app, alive) {
  root.append(loading(4));
  const { senders } = await api('/api/senders');
  if (!alive()) return;
  clear(root);
  if (!senders.length) {
    root.append(h('div', { class: 'card' }, emptyState('users', 'Aucun expéditeur', 'Synchronisez votre compte pour analyser vos expéditeurs.')));
    return;
  }
  const state = { q: '', tab: 'all', sort: 'count', dir: 'desc', page: 1, size: 100, selected: new Set() };
  const maxCount = Math.max(...senders.map(s => s.count));
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Rechercher un expéditeur ou un domaine…' });
  const tabs = h('div', { class: 'seg' });
  const selBar = h('div');
  const holder = h('div');
  const pager = h('div', { class: 'pager' });
  const counts = { all: senders.length, newsletters: senders.filter(s => s.newsletter).length,
    keep: senders.filter(s => s.list === 'keep').length, watch: senders.filter(s => s.list === 'watch').length,
    block: senders.filter(s => s.list === 'block').length, inactive: senders.filter(s => s.unread === s.count && s.count >= 3).length };
  const TABS = [['all', 'Tous'], ['newsletters', 'Newsletters'], ['inactive', 'Jamais ouverts'], ['keep', 'À conserver'], ['watch', 'À surveiller'], ['block', 'À bloquer']];
  TABS.forEach(([key, label]) => tabs.append(h('button', { class: key === state.tab ? 'on' : '', onclick: e => {
    state.tab = key; state.page = 1; tabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); draw();
  } }, `${label} (${num(counts[key])})`)));
  search.addEventListener('input', debounce(() => { state.q = search.value.trim().toLowerCase(); state.page = 1; draw(); }, 200));

  const totalMsgs = senders.reduce((a, s) => a + s.count, 0);
  root.append(
    h('div', { class: 'grid tiles', style: { marginBottom: '16px' } },
      tileStat('users', 'Expéditeurs distincts', num(senders.length), `${num(totalMsgs)} messages reçus`),
      tileStat('newspaper', 'Envoient des newsletters', num(counts.newsletters), 'avec en-tête de désabonnement'),
      tileStat('eyeOff', 'Jamais ouverts', num(counts.inactive), 'au moins 3 messages, tous non lus'),
      tileStat('shieldCheck', 'Listes personnelles', `${num(counts.keep)} · ${num(counts.watch)} · ${num(counts.block)}`, 'conserver · surveiller · bloquer')),
    h('div', { class: 'toolbar' }, h('div', { class: 'search grow', style: { minWidth: '260px' } }, icon('search'), search), tabs),
    selBar, holder, pager);

  const filtered = () => {
    let list = senders;
    if (state.tab === 'newsletters') list = list.filter(s => s.newsletter);
    else if (state.tab === 'inactive') list = list.filter(s => s.unread === s.count && s.count >= 3);
    else if (state.tab !== 'all') list = list.filter(s => s.list === state.tab);
    if (state.q) list = list.filter(s => `${s.email} ${s.name} ${s.domain}`.toLowerCase().includes(state.q));
    const k = state.sort, dir = state.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => (typeof a[k] === 'string' ? a[k].localeCompare(b[k]) : a[k] - b[k]) * dir);
  };

  const setList = async (emails, list) => {
    try {
      await api('/api/senders/list', { method: 'POST', body: { emails, list } });
      senders.forEach(s => { if (emails.includes(s.email)) s.list = list === 'none' ? null : list; });
      toast(list === 'none' ? 'Expéditeur(s) retiré(s) des listes.' : `${plural(emails.length, 'expéditeur ajouté', 'expéditeurs ajoutés')} à « ${LISTS[list].label} ».`);
      if (list === 'block') toast('Leurs messages apparaissent désormais dans Nettoyage › Expéditeurs bloqués. Pour bloquer les futurs envois, créez un filtre Gmail.', 'info', 8000);
      state.selected.clear(); draw();
    } catch (error) { handleError(error); }
  };

  const cleanDialog = emails => {
    if (!requireRole(app, 'gestion')) return;
    const chosen = senders.filter(s => emails.includes(s.email));
    const total = chosen.reduce((a, s) => a + s.count, 0);
    const age = h('select', { class: 'input' }, [['0', 'Tous leurs messages'], ['30', 'Plus de 30 jours'], ['90', 'Plus de 3 mois'], ['365', 'Plus d’un an']]
      .map(([v, l]) => h('option', { value: v }, l)));
    const action = h('select', { class: 'input' }, h('option', { value: 'trash' }, 'Mettre à la corbeille'), h('option', { value: 'archive' }, 'Archiver'));
    modal({
      title: `Nettoyer ${plural(emails.length, 'expéditeur', 'expéditeurs')}`, iconName: 'sparkles',
      text: `${num(total)} messages au total. Les messages protégés (factures, correspondants, pièces jointes, étoiles…) sont automatiquement exclus.`,
      body: h('div', { class: 'form-grid' }, h('label', { class: 'field' }, h('span', null, 'Messages concernés'), age),
        h('label', { class: 'field' }, h('span', null, 'Action'), action)),
      actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Continuer', kind: 'primary', onClick: async () => {
        const target = { senders: emails, older_days: Number(age.value) || undefined };
        const preview = await previewTarget(action.value, target);
        if (!preview.count) { toast('Aucun message non protégé ne correspond à ces critères.', 'info'); return false; }
        setTimeout(async () => {
          const result = await runAction(app, action.value, target, { count: preview.count, size: preview.size,
            origin: plural(emails.length, 'expéditeur', 'expéditeurs') });
          if (result?.status === 'done') { state.selected.clear(); draw(); }
        }, 0);
        return true;
      } }],
    });
  };

  function drawSelection() {
    const emails = [...state.selected];
    if (!emails.length) { clear(selBar); return; }
    clear(selBar, h('div', { class: 'selection-bar' },
      h('span', { class: 'sel-count' }, plural(emails.length, 'expéditeur sélectionné', 'expéditeurs sélectionnés')),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn sm', onclick: () => app.navigate('emails', { sender: emails.join(',') }) }, icon('mail'), 'Voir les messages'),
      h('button', { class: 'btn sm primary', onclick: () => cleanDialog(emails) }, icon('sparkles'), 'Nettoyer'),
      h('button', { class: 'btn sm', onclick: () => app.navigate('abonnements', { selection: emails.join(',') }) }, icon('userMinus'), 'Se désabonner'),
      h('button', { class: 'btn sm', onclick: e => menu(e.currentTarget, [
        { label: 'Listes' },
        ...Object.entries(LISTS).map(([key, l]) => ({ text: l.label, icon: l.icon, onClick: () => setList(emails, key) })),
        { text: 'Retirer des listes', icon: 'x', onClick: () => setList(emails, 'none') }, '-',
        { text: 'Créer un filtre Gmail…', icon: 'filter', onClick: () => filterDialog(app, { from: emails.join(' OR ') }) },
      ]) }, icon('tag'), 'Listes et filtres'),
      h('button', { class: 'btn ghost sm icon', title: 'Désélectionner', onclick: () => { state.selected.clear(); draw(); } }, icon('x'))));
  }

  const th = (key, label, cls = '') => h('th', { class: `sortable ${cls}`, onclick: () => {
    state.dir = state.sort === key && state.dir === 'desc' ? 'asc' : 'desc'; state.sort = key; draw();
  } }, label, state.sort === key ? h('span', { class: 'arrow' }, state.dir === 'desc' ? '↓' : '↑') : null);

  function draw() {
    const list = filtered();
    const pages = Math.max(1, Math.ceil(list.length / state.size));
    state.page = Math.min(state.page, pages);
    const slice = list.slice((state.page - 1) * state.size, state.page * state.size);
    if (!slice.length) {
      clear(holder, h('div', { class: 'card' }, emptyState('users', 'Aucun expéditeur', 'Aucun expéditeur ne correspond à ces critères.')));
      clear(pager); drawSelection(); return;
    }
    const all = h('input', { type: 'checkbox', 'aria-label': 'Tout sélectionner' });
    const n = slice.filter(s => state.selected.has(s.email)).length;
    all.checked = n === slice.length; all.indeterminate = n > 0 && n < slice.length;
    all.addEventListener('change', () => { slice.forEach(s => (all.checked ? state.selected.add(s.email) : state.selected.delete(s.email))); draw(); });
    const rows = slice.map(s => {
      const [tone, text] = METHOD_BADGE[s.unsub_method] || METHOD_BADGE.none;
      const list = s.list ? LISTS[s.list] : null;
      return h('tr', { class: `clickable ${state.selected.has(s.email) ? 'selected' : ''}`, onclick: () => app.navigate('emails', { sender: s.email }) },
        h('td', { class: 'cb' }, h('input', { type: 'checkbox', checked: state.selected.has(s.email), onclick: e => e.stopPropagation(),
          onchange: e => { e.target.checked ? state.selected.add(s.email) : state.selected.delete(s.email); draw(); } })),
        h('td', null, h('div', { class: 'sender-cell' }, h('span', { class: 'avatar sm', style: avatarStyle(s.email) }, initials(s.name)),
          h('div', { style: { minWidth: 0 } }, h('div', { class: 'nm' }, s.name || s.email), h('div', { class: 'ad' }, s.email)))),
        h('td', { class: 'num' }, h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('div', { class: 'meter', style: { width: '60px' } },
          h('i', { style: { width: `${(s.count / maxCount) * 100}%` } })), h('b', null, num(s.count)))),
        h('td', { class: 'num' }, s.unread ? h('span', null, num(s.unread), h('span', { class: 'faint' }, ` (${Math.round((s.unread / s.count) * 100)} %)`)) : h('span', { class: 'faint' }, '0')),
        h('td', { class: 'num hide-sm' }, s.per_month ? `${String(s.per_month).replace('.', ',')} / mois` : h('span', { class: 'faint' }, '< 0,1')),
        h('td', { class: 'date' }, date(s.last)),
        h('td', { class: 'num muted hide-sm' }, bytes(s.size)),
        h('td', { class: 'hide-sm' }, h('span', { class: `badge ${tone}` }, text)),
        h('td', null, list ? h('span', { class: `badge ${list.badge}` }, icon(list.icon), list.label) : null,
          s.spam ? h('span', { class: 'badge bad', style: { marginLeft: '4px' } }, icon('alert'), 'Suspect') : null),
        h('td', { class: 'right' }, h('button', { class: 'btn ghost sm icon', 'aria-label': 'Actions', onclick: e => {
          e.stopPropagation();
          menu(e.currentTarget, [
            { text: 'Voir les messages', icon: 'mail', onClick: () => app.navigate('emails', { sender: s.email }) },
            { text: 'Nettoyer…', icon: 'sparkles', onClick: () => cleanDialog([s.email]) },
            s.unsub_method !== 'none' ? { text: 'Se désabonner…', icon: 'userMinus', onClick: () => app.navigate('abonnements', { selection: s.email }) } : null,
            '-', ...Object.entries(LISTS).map(([key, l]) => ({ text: l.label, icon: l.icon, onClick: () => setList([s.email], key) })),
            s.list ? { text: 'Retirer des listes', icon: 'x', onClick: () => setList([s.email], 'none') } : null,
            '-', { text: 'Créer un filtre Gmail…', icon: 'filter', onClick: () => filterDialog(app, { from: s.email }) },
          ].filter(Boolean));
        } }, icon('more'))));
    });
    clear(holder, h('div', { class: 'table-wrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', { class: 'cb' }, all), th('name', 'Expéditeur'), th('count', 'Messages', 'num'),
        th('unread', 'Non lus', 'num'), th('per_month', 'Fréquence', 'num hide-sm'), th('last', 'Dernier'), th('size', 'Stockage', 'num hide-sm'),
        h('th', { class: 'hide-sm' }, 'Désabonnement'), h('th', null, 'Liste'), h('th'))),
      h('tbody', null, rows))));
    clear(pager, h('span', null, `${num(list.length)} expéditeur(s)`), h('span', { class: 'grow' }),
      h('button', { class: 'btn sm icon', disabled: state.page <= 1, 'aria-label': 'Page précédente', onclick: () => { state.page--; draw(); } }, icon('chevronLeft')),
      h('span', null, `Page ${state.page} / ${pages}`),
      h('button', { class: 'btn sm icon', disabled: state.page >= pages, 'aria-label': 'Page suivante', onclick: () => { state.page++; draw(); } }, icon('chevronRight')));
    drawSelection();
  }
  draw();
}

export function tileStat(iconName, label, value, sub) {
  return h('div', { class: 'card tile' }, h('div', { class: 't-label' }, icon(iconName), label), h('div', { class: 't-value' }, value), h('div', { class: 't-sub' }, sub));
}

export function avatarStyle(seed) {
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  return { background: `linear-gradient(135deg, hsl(${hue} 55% 45%), hsl(${(hue + 40) % 360} 60% 38%))` };
}
