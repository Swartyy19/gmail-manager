// Règles personnalisées (avec simulation) et filtres Gmail.
import { h, clear, icon, api, num, bytes, date, ago, emptyState, loading, handleError, toast, drawer, confirmDialog,
  trackJob, plural, CATEGORIES, categoryTag } from '../core.js';
import { filterDialog, requireRole, openMessage } from '../ops.js';

const ACTIONS = {
  archive: { label: 'Archiver', icon: 'archive' },
  read: { label: 'Marquer comme lu', icon: 'mailOpen' },
  label_add: { label: 'Classer dans un libellé', icon: 'tag' },
  trash: { label: 'Mettre à la corbeille', icon: 'trash', destructive: true },
  spam: { label: 'Signaler comme spam', icon: 'ban', destructive: true },
  protect: { label: 'Toujours conserver (protection)', icon: 'shieldCheck' },
};
const TEMPLATES = [
  { name: 'Archiver les newsletters après 30 jours', conditions: { newsletter: true, older_than: 30 }, action: { type: 'archive' }, icon: 'newspaper' },
  { name: 'Promotions de plus de 60 jours à la corbeille', conditions: { category: 'CATEGORY_PROMOTIONS', older_than: 60 }, action: { type: 'trash' }, icon: 'tag' },
  { name: 'Marquer comme lues les notifications de plus de 7 jours', conditions: { category: 'CATEGORY_UPDATES', older_than: 7, unread: true }, action: { type: 'read' }, icon: 'bell' },
  { name: 'Toujours conserver un expéditeur', conditions: { sender: '' }, action: { type: 'protect' }, icon: 'shieldCheck', enabled: true },
  { name: 'Classer un expéditeur dans un libellé', conditions: { sender: '' }, action: { type: 'label_add' }, icon: 'tag' },
];

export function describe(rule, labels = []) {
  const c = rule.conditions, parts = [];
  if (c.sender) parts.push(`Expéditeur contient « ${c.sender} »`);
  if (c.domain) parts.push(`Domaine ${c.domain}`);
  if (c.subject) parts.push(`Objet contient « ${c.subject} »`);
  if (c.category) parts.push(`Catégorie ${CATEGORIES[c.category]?.name || c.category}`);
  if (c.label) parts.push(`Libellé ${labels.find(l => l.id === c.label)?.name || c.label}`);
  if (c.newsletter) parts.push('Newsletter');
  if (c.unread === true) parts.push('Non lu');
  if (c.unread === false) parts.push('Lu');
  if (c.older_than) parts.push(`Plus de ${c.older_than} jours`);
  if (c.larger_than_mb) parts.push(`Plus de ${c.larger_than_mb} Mo`);
  return parts;
}

export async function render(root, app, alive) {
  root.append(loading(3));
  const [{ rules }, { labels }] = await Promise.all([api('/api/rules'), api('/api/labels')]);
  if (!alive()) return;
  const userLabels = labels.filter(l => l.type === 'user');
  clear(root);

  root.append(h('div', { class: 'notice', style: { marginBottom: '16px' } }, icon('info'), h('div', null,
    h('b', null, 'Règles locales. '), 'Elles s’appliquent aux messages indexés, après chaque synchronisation lorsque l’application est ouverte (ou via la tâche planifiée décrite dans le guide). ',
    'Les règles destructives sont créées désactivées et les messages protégés sont exclus par défaut. Utilisez « Simuler » pour voir les conséquences avant activation.')));

  // Modèles
  root.append(h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Créer une règle'),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary sm', onclick: () => editor(app, null, userLabels, refresh) }, icon('plus'), 'Règle vierge'))),
  h('div', { class: 'grid tiles' }, TEMPLATES.map(t => h('button', { class: 'card tile', onclick: () => editor(app, { ...t, conditions: { ...t.conditions }, action: { ...t.action } }, userLabels, refresh) },
    h('div', { class: 't-label' }, icon(t.icon), 'Modèle'), h('div', { style: { fontWeight: 600, marginTop: '8px' } }, t.name),
    h('div', { class: 't-sub' }, ACTIONS[t.action.type].label))))));

  // Liste des règles
  const list = h('div', { class: 'stack', style: { gap: '10px' } });
  root.append(h('div', { class: 'section' }, h('div', { class: 'card-head' }, h('h2', null, `Mes règles (${rules.length})`)), list));
  const drawList = () => {
    if (!rules.length) { clear(list, h('div', { class: 'card' }, emptyState('zap', 'Aucune règle', 'Partez d’un modèle ci-dessus pour automatiser votre tri.'))); return; }
    clear(list, rules.map(rule => {
      const a = ACTIONS[rule.action.type] || ACTIONS.archive;
      const toggle = h('input', { type: 'checkbox', checked: rule.enabled, 'aria-label': 'Activer la règle', onchange: async e => {
        if (e.target.checked && a.destructive) {
          const ok = await confirmDialog({ title: 'Activer une règle destructive ?', danger: true, confirmLabel: 'Activer',
            text: `« ${rule.name} » s’exécutera automatiquement après chaque synchronisation (${a.label.toLowerCase()}). Les opérations restent annulables depuis l’historique.` });
          if (!ok) { e.target.checked = false; return; }
        }
        try { await api('/api/rules', { method: 'POST', body: { rule: { ...rule, enabled: e.target.checked } } }); rule.enabled = e.target.checked;
          toast(rule.enabled ? 'Règle activée.' : 'Règle désactivée.'); } catch (error) { handleError(error); e.target.checked = !e.target.checked; }
      } });
      return h('div', { class: 'card rule-card' },
        h('div', { class: 'ico', style: { width: '40px', height: '40px', borderRadius: '12px', display: 'grid', placeItems: 'center', background: a.destructive ? 'var(--bad-soft)' : 'var(--accent-soft)', color: a.destructive ? 'var(--bad)' : 'var(--accent)' } }, icon(a.icon)),
        h('div', { style: { minWidth: 0 } }, h('h3', null, rule.name),
          h('div', { class: 'cond' }, describe(rule, userLabels).map(p => h('span', { class: 'badge' }, p)), h('span', { class: 'badge accent' }, '→ ', a.label),
            rule.conditions.skip_protected === false ? h('span', { class: 'badge warn' }, 'inclut les protégés') : null),
          h('div', { class: 'faint', style: { fontSize: '12px', marginTop: '6px' } }, rule.last_run ? `Dernière exécution ${ago(rule.last_run)}` : 'Jamais exécutée')),
        h('div', { class: 'row' },
          h('label', { class: 'switch', title: rule.enabled ? 'Active' : 'Désactivée' }, toggle),
          h('button', { class: 'btn sm', onclick: () => editor(app, rule, userLabels, refresh, true) }, icon('flask'), 'Simuler'),
          rule.action.type !== 'protect' ? h('button', { class: 'btn sm', onclick: () => runNow(app, rule, refresh) }, icon('play'), 'Exécuter') : null,
          h('button', { class: 'btn ghost sm icon', title: 'Modifier', onclick: () => editor(app, rule, userLabels, refresh) }, icon('sliders')),
          h('button', { class: 'btn ghost sm icon', title: 'Supprimer', onclick: async () => {
            if (!await confirmDialog({ title: `Supprimer « ${rule.name} » ?`, text: 'La règle est supprimée de Gmail Manager. Les opérations déjà effectuées ne sont pas modifiées.', danger: true, confirmLabel: 'Supprimer' })) return;
            try { await api(`/api/rules/${rule.id}/delete`, { method: 'POST' }); rules.splice(rules.indexOf(rule), 1); drawList(); } catch (error) { handleError(error); }
          } }, icon('trash'))));
    }));
  };
  drawList();
  async function refresh() {
    const fresh = await api('/api/rules');
    rules.splice(0, rules.length, ...fresh.rules);
    drawList();
  }

  // Filtres Gmail
  const filtersCard = h('div', { class: 'card section' });
  root.append(filtersCard);
  const drawFilters = async () => {
    clear(filtersCard, h('div', { class: 'card-head' }, h('h2', null, 'Filtres Gmail'), h('span', { class: 'hint' }, 'exécutés par Gmail, même application fermée'),
      h('div', { class: 'actions' }, h('button', { class: 'btn sm', onclick: () => filterDialog(app, { onDone: drawFilters }) }, icon('plus'), 'Nouveau filtre'))));
    try {
      const { filters } = await api('/api/filters');
      if (!filters.length) { filtersCard.append(h('div', { class: 'faint' }, 'Aucun filtre dans ce compte Gmail.')); return; }
      const name = id => userLabels.find(l => l.id === id)?.name || { INBOX: 'Boîte de réception', UNREAD: 'Non lu', TRASH: 'Corbeille', SPAM: 'Spam', STARRED: 'Suivi', IMPORTANT: 'Important' }[id] || id;
      filtersCard.append(h('div', { class: 'table-wrap' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, h('th', null, 'Critères'), h('th', null, 'Actions'))),
        h('tbody', null, filters.map(f => h('tr', null,
          h('td', null, h('div', { class: 'cond' }, Object.entries(f.criteria || {}).map(([k, v]) => h('span', { class: 'badge' }, `${{ from: 'De', to: 'À', subject: 'Objet', query: 'Mots', negatedQuery: 'Sans', hasAttachment: 'Pièce jointe', size: 'Taille' }[k] || k} : ${v}`)))),
          h('td', null, h('div', { class: 'cond' },
            ...(f.action?.removeLabelIds || []).map(id => h('span', { class: 'badge warn' }, id === 'INBOX' ? 'Archiver' : `Retirer ${name(id)}`)),
            ...(f.action?.addLabelIds || []).map(id => h('span', { class: `badge ${id === 'TRASH' ? 'bad' : 'accent'}` }, id === 'TRASH' ? 'Supprimer' : `Ajouter ${name(id)}`)),
            f.action?.forward ? h('span', { class: 'badge' }, `Transférer à ${f.action.forward}`) : null))))))));
    } catch (error) {
      filtersCard.append(h('div', { class: 'notice warn' }, icon('key'), h('div', null, `${error.message} `,
        h('a', { href: '#/comptes' }, 'Accorder l’autorisation « Filtres »'), ' pour consulter et créer des filtres.')));
    }
  };
  drawFilters();
}

async function runNow(app, rule, after) {
  if (!requireRole(app, 'gestion')) return;
  try {
    const sim = await api('/api/rules/simulate', { method: 'POST', body: { rule } });
    if (!sim.count) { toast('Aucun message concerné actuellement.', 'info'); return; }
    const a = ACTIONS[rule.action.type];
    const ok = await confirmDialog({ title: `Exécuter « ${rule.name} » ?`, danger: a.destructive, confirmLabel: a.label, iconName: a.icon,
      text: `${plural(sim.count, 'message sera concerné', 'messages seront concernés')} (${bytes(sim.size)}). ${sim.excluded ? `${num(sim.excluded)} message(s) protégé(s) exclu(s). ` : ''}L’opération sera annulable depuis l’historique.` });
    if (!ok) return;
    const { job } = await api(`/api/rules/${rule.id}/run`, { method: 'POST' });
    const result = await trackJob(job);
    if (result.status === 'done') { toast(`Règle exécutée : ${plural(result.result.done || 0, 'message traité', 'messages traités')}.`); after(); }
  } catch (error) { handleError(error); }
}

function editor(app, rule, labels, onSaved, simulateNow = false) {
  const r = rule ? JSON.parse(JSON.stringify(rule)) : { name: '', enabled: false, conditions: {}, action: { type: 'archive' } };
  const c = r.conditions;
  const input = (key, placeholder, type = 'text') => h('input', { class: 'input', type, placeholder, value: c[key] ?? '', min: type === 'number' ? 0 : null,
    oninput: e => { c[key] = type === 'number' ? (e.target.value ? Number(e.target.value) : undefined) : e.target.value.trim() || undefined; } });
  const field = (label, control, hint) => h('label', { class: 'field' }, h('span', null, label), control, hint ? h('small', null, hint) : null);
  const name = h('input', { class: 'input', value: r.name, placeholder: 'Nom de la règle', oninput: e => { r.name = e.target.value; } });
  const category = h('select', { class: 'input', onchange: e => { c.category = e.target.value || undefined; } },
    h('option', { value: '' }, 'Toutes'), Object.entries(CATEGORIES).map(([k, v]) => h('option', { value: k, selected: c.category === k }, v.name)));
  const label = h('select', { class: 'input', onchange: e => { c.label = e.target.value || undefined; } },
    h('option', { value: '' }, 'Tous'), labels.map(l => h('option', { value: l.id, selected: c.label === l.id }, l.name)));
  const unread = h('select', { class: 'input', onchange: e => { c.unread = e.target.value === '' ? undefined : e.target.value === 'true'; } },
    h('option', { value: '' }, 'Indifférent'), h('option', { value: 'true', selected: c.unread === true }, 'Non lus uniquement'),
    h('option', { value: 'false', selected: c.unread === false }, 'Lus uniquement'));
  const newsletter = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: Boolean(c.newsletter), onchange: e => { c.newsletter = e.target.checked || undefined; } }), 'Uniquement les newsletters');
  const skip = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: c.skip_protected !== false, onchange: e => { c.skip_protected = e.target.checked; } }), 'Exclure les messages protégés (recommandé)');
  const labelTarget = h('select', { class: 'input', onchange: e => { r.action.label_id = e.target.value || undefined; } },
    h('option', { value: '' }, 'Choisir un libellé…'), labels.map(l => h('option', { value: l.id, selected: r.action.label_id === l.id }, l.name)));
  const newLabel = h('input', { class: 'input', placeholder: 'ou nouveau libellé', value: r.action.label_name || '', oninput: e => { r.action.label_name = e.target.value.trim() || undefined; } });
  const labelRow = h('div', { class: 'form-grid' }, labelTarget, newLabel);
  const actionSelect = h('select', { class: 'input', onchange: e => { r.action = { type: e.target.value }; labelRow.style.display = e.target.value === 'label_add' ? '' : 'none'; } },
    Object.entries(ACTIONS).map(([k, v]) => h('option', { value: k, selected: r.action.type === k }, v.label)));
  labelRow.style.display = r.action.type === 'label_add' ? '' : 'none';
  const results = h('div');

  const simulate = async () => {
    clear(results, loading(2));
    try {
      const sim = await api('/api/rules/simulate', { method: 'POST', body: { rule: r } });
      clear(results,
        h('div', { class: 'summary-box', style: { margin: '6px 0 12px' } },
          h('div', null, h('b', null, num(sim.count)), h('span', null, 'messages concernés aujourd’hui')),
          h('div', null, h('b', null, bytes(sim.size)), h('span', null, 'taille cumulée')),
          h('div', null, h('b', null, num(sim.excluded)), h('span', null, 'protégés exclus'))),
        sim.rows.length ? h('div', { class: 'table-wrap', style: { maxHeight: '340px' } }, h('table', { class: 't' },
          h('thead', null, h('tr', null, h('th', null, 'Expéditeur'), h('th', null, 'Objet'), h('th', null, 'Catégorie'), h('th', { class: 'right' }, 'Date'))),
          h('tbody', null, sim.rows.map(m => h('tr', { class: 'clickable', onclick: () => openMessage(app, m.id) },
            h('td', null, h('div', { class: 'who' }, m.sender)), h('td', { class: 'subject-cell' }, h('div', { class: 'subj' }, m.subject)),
            h('td', null, categoryTag(m.category)), h('td', { class: 'date right' }, date(m.date))))))) : h('div', { class: 'faint' }, 'Aucun message ne correspond actuellement.'),
        sim.count > sim.rows.length ? h('div', { class: 'faint', style: { fontSize: '12px', marginTop: '6px' } }, `Aperçu limité aux ${sim.rows.length} plus récents.`) : null);
    } catch (error) { clear(results, h('div', { class: 'notice bad' }, icon('alert'), error.message)); }
  };

  const d = drawer({
    title: rule?.id ? 'Modifier la règle' : 'Nouvelle règle', subtitle: 'Toutes les conditions renseignées doivent être réunies.',
    body: h('div', { class: 'stack', style: { gap: '18px' } },
      field('Nom', name),
      h('div', null, h('div', { class: 'nav-label', style: { padding: '0 0 8px' } }, 'Conditions'),
        h('div', { class: 'form-grid' },
          field('Expéditeur contient', input('sender', 'nom ou adresse')), field('Domaine', input('domain', 'exemple.com')),
          field('Objet contient', input('subject', 'mot-clé')), field('Catégorie', category), field('Libellé', label),
          field('Statut', unread), field('Ancienneté minimale (jours)', input('older_than', '30', 'number')),
          field('Taille minimale (Mo)', input('larger_than_mb', '5', 'number'))),
        h('div', { class: 'row wrap', style: { marginTop: '12px', gap: '22px' } }, newsletter, skip)),
      h('div', null, h('div', { class: 'nav-label', style: { padding: '0 0 8px' } }, 'Action'), actionSelect, h('div', { style: { marginTop: '10px' } }, labelRow)),
      h('div', null, h('div', { class: 'row' }, h('div', { class: 'nav-label', style: { padding: 0 } }, 'Simulation'), h('span', { class: 'grow' }),
        h('button', { class: 'btn sm', onclick: simulate }, icon('flask'), 'Simuler')), results)),
    foot: [h('span', { class: 'grow faint' }, 'Les règles destructives sont enregistrées désactivées.'),
      h('button', { class: 'btn ghost', onclick: () => d.close() }, 'Annuler'),
      h('button', { class: 'btn primary', onclick: async () => {
        if (!r.name.trim()) { toast('Nommez la règle.', 'warn'); return; }
        if (r.action.type === 'label_add' && !r.action.label_id && !r.action.label_name) { toast('Choisissez un libellé.', 'warn'); return; }
        if (!rule?.id) r.enabled = ACTIONS[r.action.type].destructive ? false : Boolean(r.enabled || r.action.type === 'protect');
        if (rule?.id && ACTIONS[r.action.type].destructive && r.action.type !== rule.action.type) r.enabled = false;
        try {
          await api('/api/rules', { method: 'POST', body: { rule: r } });
          toast(r.enabled ? 'Règle enregistrée et active.' : 'Règle enregistrée (désactivée).'); d.close(); onSaved();
        } catch (error) { handleError(error); }
      } }, icon('check'), 'Enregistrer')],
  });
  if (simulateNow) simulate();
}
