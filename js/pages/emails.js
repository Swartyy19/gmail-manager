// Gestion des e-mails : recherche, filtres, tri, sélection en masse et actions groupées.
import { h, clear, icon, api, num, bytes, date, debounce, emptyState, handleError, categoryTag, CATEGORIES, plural, menu } from '../core.js';
import { runAction, pickLabel, openMessage, filterDialog } from '../ops.js';

const AGE = [['', 'Toutes les dates'], ['30', 'Plus de 30 jours'], ['90', 'Plus de 3 mois'], ['180', 'Plus de 6 mois'], ['365', 'Plus d’un an'], ['730', 'Plus de 2 ans']];
const SIZE = [['', 'Toutes les tailles'], ['1', 'Plus de 1 Mo'], ['5', 'Plus de 5 Mo'], ['10', 'Plus de 10 Mo'], ['25', 'Plus de 25 Mo']];
const BOX = [['', 'Reçus'], ['inbox', 'Réception'], ['archived', 'Archivés'], ['sent', 'Envoyés'], ['all', 'Tous']];

export async function render(root, app, alive) {
  const p = app.params;
  const state = {
    filters: { q: p.q || '', gmail_q: '', box: p.box || '', status: p.status || '', category: p.category || '', label: p.label || '',
      older_days: p.older_days || '', min_size_mb: p.min_size_mb || '', newsletter: p.newsletter || '', attachment: p.attachment || '',
      sender: p.sender || '', sort: p.sort || 'date', dir: p.dir || 'desc' },
    gmailMode: false, page: 1, size: 50, data: null, selected: new Set(), all: false, labels: [],
  };
  const labelsReq = api('/api/labels').then(r => { state.labels = r.labels.filter(l => l.type === 'user'); }).catch(() => {});

  const searchInput = h('input', { class: 'input', type: 'search', placeholder: 'Rechercher (expéditeur, objet, extrait)…', value: state.filters.q });
  const gmailChip = h('button', { class: 'chip', title: 'Recherche côté Gmail : syntaxe complète (from:, older_than:, has:attachment…) et corps des messages' }, icon('search'), 'Recherche Gmail');
  const toolbar = h('div', { class: 'toolbar' });
  const filterBar = h('div', { class: 'toolbar filters' });
  // Sur téléphone, les filtres sont repliés derrière ce bouton (masqué sur PC par la feuille de style).
  const filtersToggle = h('button', { class: 'chip filters-toggle', onclick: () => filterBar.classList.toggle('open') }, icon('filter'), 'Filtres');
  const selBar = h('div');
  const tableHolder = h('div');
  const pager = h('div', { class: 'pager' });
  root.append(toolbar, filterBar, selBar, tableHolder, pager);

  const reload = async (resetPage = true) => {
    if (resetPage) state.page = 1;
    state.selected.clear(); state.all = false;
    const query = { ...state.filters, page: state.page, size: state.size };
    if (state.gmailMode) { query.gmail_q = state.filters.q; query.q = ''; }
    tableHolder.style.opacity = '0.55';
    try {
      state.data = await api('/api/messages', { query });
    } catch (error) { handleError(error); tableHolder.style.opacity = ''; return; }
    if (!alive()) return;
    tableHolder.style.opacity = '';
    drawTable(); drawSelection(); drawPager();
  };
  const setFilter = (key, value) => { state.filters[key] = value; drawFilters(); reload(); };

  searchInput.addEventListener('input', debounce(() => { state.filters.q = searchInput.value.trim(); reload(); }, 350));
  gmailChip.addEventListener('click', () => {
    state.gmailMode = !state.gmailMode;
    gmailChip.classList.toggle('on', state.gmailMode);
    searchInput.placeholder = state.gmailMode ? 'Recherche Gmail : ex. from:boutique older_than:1y has:attachment' : 'Rechercher (expéditeur, objet, extrait)…';
    if (searchInput.value) reload();
  });
  const box = h('div', { class: 'seg' }, BOX.map(([value, label]) => h('button', { class: state.filters.box === value ? 'on' : '',
    onclick: e => { box.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); setFilter('box', value); } }, label)));
  toolbar.append(h('div', { class: 'search grow', style: { minWidth: '260px' } }, icon('search'), searchInput), gmailChip, filtersToggle, box);

  const select = (key, options, width = '170px') => {
    const el = h('select', { class: 'input', style: { width }, onchange: e => setFilter(key, e.target.value) },
      options.map(([v, l]) => h('option', { value: v, selected: state.filters[key] === v }, l)));
    return el;
  };
  const toggleChip = (key, label, iconName, value = '1') => h('button', { class: `chip ${state.filters[key] === value ? 'on' : ''}`,
    onclick: () => setFilter(key, state.filters[key] === value ? '' : value) }, icon(iconName), label);

  function drawFilters() {
    const f = state.filters;
    const active = ['status', 'category', 'label', 'older_days', 'min_size_mb', 'newsletter', 'attachment', 'sender'].some(k => f[k]);
    filtersToggle.classList.toggle('on', active);
    clear(filterBar,
      toggleChip('status', 'Non lus', 'mail', 'unread'), toggleChip('status', 'Suivis', 'star', 'starred'),
      select('category', [['', 'Toutes catégories'], ...Object.entries(CATEGORIES).map(([k, c]) => [k, c.name])]),
      select('label', [['', 'Tous libellés'], ...state.labels.map(l => [l.id, l.name])], '150px'),
      select('older_days', AGE), select('min_size_mb', SIZE, '160px'),
      toggleChip('newsletter', 'Newsletters', 'newspaper'), toggleChip('attachment', 'Pièces jointes', 'clip'),
      f.sender ? h('button', { class: 'chip on', title: f.sender, onclick: () => setFilter('sender', '') }, icon('user'),
        f.sender.includes(',') ? `${f.sender.split(',').length} expéditeurs` : f.sender, icon('x', 'x')) : null,
      active ? h('button', { class: 'btn ghost sm', onclick: () => {
        Object.assign(state.filters, { status: '', category: '', label: '', older_days: '', min_size_mb: '', newsletter: '', attachment: '', sender: '' });
        drawFilters(); reload();
      } }, icon('x'), 'Réinitialiser') : null);
  }

  const selectedCount = () => (state.all ? state.data.total : state.selected.size);
  const target = () => (state.all ? { filter: currentFilter() } : { ids: [...state.selected] });
  const currentFilter = () => {
    const f = { ...state.filters };
    if (state.gmailMode) { f.gmail_q = f.q; f.q = ''; }
    return f;
  };
  const selectionSize = () => (state.all ? state.data.total_size : state.data.rows.filter(r => state.selected.has(r.id)).reduce((a, r) => a + r.size, 0));
  const protectedInSelection = () => (state.all ? 0 : state.data.rows.filter(r => state.selected.has(r.id) && r.protected).length);

  async function act(kind, params = {}, labelName = '') {
    const result = await runAction(app, kind, target(), { count: selectedCount(), size: selectionSize(),
      protectedCount: protectedInSelection(), params, labelName });
    if (result?.status === 'done') reload(false);
  }

  function drawSelection() {
    const count = selectedCount();
    if (!count) { clear(selBar); return; }
    const rows = state.data.rows.filter(r => state.selected.has(r.id));
    const senders = [...new Set(rows.map(r => r.email))];
    const canAll = !state.all && state.selected.size === state.data.rows.length && state.data.total > state.data.rows.length;
    clear(selBar, h('div', { class: 'selection-bar' },
      h('span', { class: 'sel-count' }, plural(count, 'sélectionné', 'sélectionnés')),
      canAll ? h('button', { class: 'btn ghost sm', onclick: () => { state.all = true; drawSelection(); } }, `Sélectionner les ${num(state.data.total)} résultats`) : null,
      state.all ? h('span', { class: 'badge accent' }, 'Tous les résultats du filtre') : null,
      h('span', { class: 'grow' }),
      h('button', { class: 'btn sm', onclick: () => act('archive') }, icon('archive'), 'Archiver'),
      h('button', { class: 'btn sm danger', onclick: () => act('trash') }, icon('trash'), 'Corbeille'),
      h('button', { class: 'btn sm', onclick: () => act('read') }, icon('mailOpen'), 'Lu'),
      h('button', { class: 'btn sm', onclick: () => act('unread') }, icon('mail'), 'Non lu'),
      h('button', { class: 'btn sm', onclick: async e => {
        const label = await pickLabel(e.currentTarget);
        if (label) act('label_add', label.label_id ? { label_id: label.label_id } : { label_name: label.label_name }, label.name);
      } }, icon('tag'), 'Libellé'),
      h('button', { class: 'btn sm', title: 'Plus d’actions', onclick: e => {
        const anchor = e.currentTarget;
        menu(anchor, [
          { text: 'Retirer un libellé…', icon: 'tag', onClick: async () => {
            const label = await pickLabel(anchor, 'Retirer un libellé');
            if (label?.label_id) act('label_remove', { label_id: label.label_id }, label.name);
          } },
          { text: 'Remettre en boîte de réception', icon: 'inbox', onClick: () => act('unarchive') },
          { text: 'Ajouter une étoile', icon: 'star', onClick: () => act('star') },
          { text: 'Signaler comme spam', icon: 'ban', onClick: () => act('spam') },
          senders.length === 1 && !state.all ? { text: 'Créer un filtre pour cet expéditeur…', icon: 'filter', onClick: () => filterDialog(app, { from: senders[0] }) } : null,
        ].filter(Boolean));
      } }, icon('more')),
      h('button', { class: 'btn ghost sm icon', title: 'Désélectionner', onclick: () => { state.selected.clear(); state.all = false; drawTable(); drawSelection(); } }, icon('x'))));
  }

  function sortHeader(key, label, cls = '') {
    const on = state.filters.sort === key;
    return h('th', { class: `sortable ${cls}`, onclick: () => {
      state.filters.dir = on && state.filters.dir === 'desc' ? 'asc' : 'desc';
      state.filters.sort = key; reload();
    } }, label, on ? h('span', { class: 'arrow' }, state.filters.dir === 'desc' ? '↓' : '↑') : null);
  }

  function drawTable() {
    const d = state.data;
    if (!d.rows.length) {
      clear(tableHolder, h('div', { class: 'card' }, emptyState('search', 'Aucun message', state.gmailMode
        ? 'Aucun résultat pour cette recherche Gmail.' : 'Aucun message indexé ne correspond à ces critères.')));
      return;
    }
    const all = h('input', { type: 'checkbox', 'aria-label': 'Tout sélectionner sur la page' });
    const pageIds = d.rows.map(r => r.id);
    const sync = () => {
      const n = pageIds.filter(id => state.selected.has(id)).length;
      all.checked = n === pageIds.length; all.indeterminate = n > 0 && n < pageIds.length;
    };
    all.addEventListener('change', () => {
      state.all = false;
      pageIds.forEach(id => (all.checked ? state.selected.add(id) : state.selected.delete(id)));
      tbody.querySelectorAll('tr').forEach(tr => { tr.classList.toggle('selected', all.checked); tr.querySelector('input').checked = all.checked; });
      drawSelection();
    });
    const tbody = h('tbody', null, d.rows.map(r => {
      const cb = h('input', { type: 'checkbox', checked: state.selected.has(r.id), 'aria-label': 'Sélectionner',
        onclick: e => e.stopPropagation(), onchange: e => {
          state.all = false;
          e.target.checked ? state.selected.add(r.id) : state.selected.delete(r.id);
          tr.classList.toggle('selected', e.target.checked); sync(); drawSelection();
        } });
      const tr = h('tr', { class: `clickable ${r.unread ? 'unread' : ''} ${state.selected.has(r.id) ? 'selected' : ''}`,
        onclick: () => openMessage(app, r.id, { onChange: () => reload(false) }) },
      h('td', { class: 'cb' }, cb),
      h('td', { class: 'dot-cell', style: { width: '18px', paddingRight: 0 } }, r.unread ? h('span', { class: 'unread-dot', title: 'Non lu' }) : null),
      h('td', { class: 'who-cell' }, h('div', { class: 'who', title: r.email }, r.sender)),
      h('td', { class: 'subject-cell' }, h('div', { class: 'subj' }, r.subject), h('div', { class: 'snip' }, r.snippet)),
      h('td', { class: 'hide-sm' }, h('div', { class: 'icons' },
        r.starred ? icon('star', 'star-on') : null, r.attachment ? icon('clip') : null,
        r.protected ? h('span', { title: `Protégé : ${r.protected}`, class: 'shield', style: { display: 'flex' } }, icon('shield')) : null,
        !r.inbox ? h('span', { title: 'Archivé', style: { display: 'flex' } }, icon('archive')) : null)),
      h('td', { class: 'hide-sm' }, categoryTag(r.category)),
      h('td', { class: 'num muted hide-sm' }, bytes(r.size)),
      h('td', { class: 'date right' }, date(r.date)));
      return tr;
    }));
    sync();
    clear(tableHolder, h('div', { class: 'table-wrap' }, h('table', { class: 't mail' },
      h('thead', null, h('tr', null, h('th', { class: 'cb' }, all), h('th', { class: 'dot-cell' }), sortHeader('sender', 'Expéditeur'), sortHeader('subject', 'Objet', 'subject-head'),
        h('th', { class: 'hide-sm' }), sortHeader('category', 'Catégorie', 'hide-sm'), sortHeader('size', 'Taille', 'num hide-sm'), sortHeader('date', 'Date', 'right'))),
      tbody)));
  }

  function drawPager() {
    const d = state.data;
    const pages = Math.max(1, Math.ceil(d.total / d.size));
    clear(pager,
      h('span', null, `${num(d.total)} message(s) · ${bytes(d.total_size)}`),
      h('span', { class: 'grow' }),
      h('select', { class: 'input', style: { width: '120px', height: '30px' }, onchange: e => { state.size = Number(e.target.value); reload(); } },
        [50, 100, 200].map(n => h('option', { value: n, selected: state.size === n }, `${n} par page`))),
      h('button', { class: 'btn sm icon', disabled: state.page <= 1, 'aria-label': 'Page précédente', onclick: () => { state.page--; reload(false); } }, icon('chevronLeft')),
      h('span', null, `Page ${num(state.page)} / ${num(pages)}`),
      h('button', { class: 'btn sm icon', disabled: state.page >= pages, 'aria-label': 'Page suivante', onclick: () => { state.page++; reload(false); } }, icon('chevronRight')));
  }

  await labelsReq;
  drawFilters();
  await reload();
}
