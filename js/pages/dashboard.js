// Tableau de bord : indicateurs, évolution, catégories, expéditeurs, potentiel de nettoyage, historique.
import { h, clear, icon, api, num, bytes, ago, loading, emptyState, CATEGORIES, plural } from '../core.js';
import { areaChart, donut, barList, sparkline } from '../charts.js';

export const GROUP_ICONS = { promotions: 'tag', newsletters: 'newspaper', notifications: 'bell', commercial: 'megaphone',
  duplicates: 'copyDup', large: 'weight', inactive: 'eyeOff', blocked: 'ban' };
export const ACTION_ICONS = { archive: 'archive', unarchive: 'inbox', read: 'mailOpen', unread: 'mail', trash: 'trash',
  untrash: 'undo', spam: 'ban', unspam: 'inbox', label_add: 'tag', label_remove: 'tag', unsubscribe: 'userMinus',
  filter: 'filter', star: 'star', unstar: 'star' };

export function historyRow(entry) {
  const tone = entry.status === 'Réussi' ? 'good' : entry.status === 'Partiel' ? 'warn' : 'bad';
  return h('div', { class: 'hist-row' }, h('div', { class: 'ico' }, icon(ACTION_ICONS[entry.action] || 'history')),
    h('div', { class: 'grow', style: { minWidth: 0 } }, h('div', null, entry.title, entry.undone ? h('span', { class: 'badge', style: { marginLeft: '8px' } }, 'Annulée') : null),
      h('div', { class: 'faint', style: { fontSize: '12px' } }, `${entry.detail?.origin || ''}${entry.detail?.origin ? ' · ' : ''}${ago(entry.created)}`)),
    h('span', { class: 'num muted' }, entry.count ? (entry.action === 'unsubscribe'
      ? plural(entry.count, 'expéditeur', 'expéditeurs') : plural(entry.count, 'message', 'messages')) : ''),
    h('span', { class: `badge ${tone}` }, entry.status));
}

export async function render(root, app, alive) {
  root.append(loading(5));
  const d = await api('/api/dashboard');
  if (!alive()) return;
  clear(root);

  if (!d.indexed) {
    root.append(h('div', { class: 'card' }, emptyState('refresh', 'Première synchronisation',
      app.syncJob || app.state.active?.syncing
        ? 'L’indexation est en cours. Les indicateurs apparaîtront au fil de l’eau (vous pouvez suivre la progression en bas à droite).'
        : 'Gmail Manager lit les métadonnées de vos messages (expéditeur, objet, taille, libellés) pour construire un index local. Le contenu des e-mails n’est jamais stocké.',
      app.syncJob ? null : h('button', { class: 'btn primary', onclick: () => app.startSync() }, icon('refresh'), 'Lancer la synchronisation'))));
    return;
  }

  if (d.pending) {
    root.append(h('div', { class: 'notice', style: { marginBottom: '18px' } }, icon('info'),
      h('div', null, h('b', null, `Indexation en cours : ${num(d.indexed)} messages analysés, ${num(d.pending)} restants. `),
        'L’API Gmail limite le débit de lecture (environ 250 messages par minute) ; les indicateurs se complètent progressivement et reprennent automatiquement après une interruption.')));
  }

  const months = d.monthly;
  const recent = months.slice(-12).map(m => m.received);
  const inboxUnread = d.inbox.unread ?? 0;
  const kpi = (iconName, label, value, sub, extra = {}) => h('div', { class: `card kpi ${extra.hero ? 'hero' : ''}` },
    extra.spark || null,
    h('div', { class: 'label' }, h('span', { class: 'ico' }, icon(iconName)), label),
    h('div', { class: 'value' }, value, extra.unit ? h('small', null, extra.unit) : null),
    h('div', { class: 'sub' }, sub), extra.action || null);

  root.append(h('div', { class: 'grid kpis' },
    kpi('mail', 'Messages', num(d.profile.messagesTotal ?? d.indexed),
      `${num(d.indexed)} indexés · ${bytes(d.size_indexed)} au total`, { spark: sparkline(recent) }),
    kpi('inbox', 'Non lus en réception', num(inboxUnread),
      `sur ${num(d.inbox.total)} messages dans la boîte de réception`),
    kpi('newspaper', 'Newsletters détectées', num(d.newsletters.senders),
      `${num(d.newsletters.messages)} messages, dont ${num(d.newsletters.unread)} non lus`, { unit: 'expéditeurs' }),
    kpi('sparkles', 'Potentiel de nettoyage', num(d.cleanup.count),
      `${bytes(d.cleanup.size)} libérables sans risque · ${num(d.cleanup.review)} autres à revoir · ${num(d.protected)} protégés`,
      { hero: true, unit: 'messages', action: h('button', { class: 'btn primary sm', style: { marginTop: '12px' }, onclick: () => app.navigate('nettoyage') }, 'Voir les recommandations', icon('chevronRight')) })));

  // Évolution + catégories
  let period = 24;
  const chartHolder = h('div');
  const drawArea = () => clear(chartHolder, areaChart(months.slice(-period), { label: 'Messages reçus' }));
  const seg = h('div', { class: 'seg' }, ...[12, 24].map(p => h('button', { class: p === period ? 'on' : '',
    onclick: e => { period = p; seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); drawArea(); } }, `${p} mois`)));
  drawArea();
  const cats = d.categories.map(c => ({ key: c.key, label: c.name, value: c.total ?? c.indexed, color: CATEGORIES[c.key].color }));
  root.append(h('div', { class: 'grid two section' },
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Messages reçus par mois'),
      h('span', { class: 'hint' }, '— trait plein : reçus · pointillés : encore non lus'), h('div', { class: 'actions' }, seg)), chartHolder),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Répartition par catégorie'),
      h('span', { class: 'hint' }, 'compteurs Gmail')),
    donut(cats, { onClick: seg => app.navigate('emails', { category: seg.key }) }))));

  // Expéditeurs + nettoyage
  const groups = d.cleanup.groups.filter(g => g.count > 0)
    .sort((a, b) => (a.level === b.level ? b.count - a.count : a.level === 'safe' ? -1 : 1));
  root.append(h('div', { class: 'grid halves section' },
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Principaux expéditeurs'),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost sm', onclick: () => app.navigate('expediteurs') }, 'Tous les expéditeurs', icon('chevronRight')))),
    barList(d.top_senders.map(s => ({ label: s.name || s.email, title: `${s.email} — ${s.unread} non lus, ${bytes(s.size)}`, value: s.count, email: s.email })),
      { onClick: item => app.navigate('emails', { sender: item.email }) })),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Nettoyage recommandé'),
      h('span', { class: 'hint' }, 'règles locales explicables')),
    groups.length ? h('div', null, groups.map(g => h('div', { class: 'group-row', onclick: () => app.navigate('nettoyage', { groupe: g.key }) },
      h('div', { class: 'ico' }, icon(GROUP_ICONS[g.key] || 'sparkles')),
      h('div', { class: 'grow' }, h('div', null, g.title), h('div', { class: 'faint', style: { fontSize: '12px' } }, g.level === 'review' ? 'À examiner' : 'Recommandation sûre')),
      h('div', { class: 'right' }, h('b', { class: 'num' }, num(g.count)), h('div', { class: 'faint', style: { fontSize: '12px' } }, bytes(g.size))),
      icon('chevronRight', 'faint'))))
      : emptyState('check', 'Rien à nettoyer', 'Aucune recommandation pour le moment.'))));

  // Tuiles complémentaires
  const tile = (iconName, label, value, sub, onClick) => h(onClick ? 'button' : 'div', { class: 'card tile', onclick: onClick || null },
    h('div', { class: 't-label' }, icon(iconName), label), h('div', { class: 't-value' }, value), h('div', { class: 't-sub' }, sub));
  root.append(h('div', { class: 'grid tiles-6 section' },
    tile('clock', 'Anciens messages', num(d.old.count), `plus de 2 ans · ${bytes(d.old.size)}`, () => app.navigate('emails', { older_days: 730 })),
    tile('weight', 'Messages volumineux', num(d.large.count), `> ${d.large.threshold_mb} Mo · ${bytes(d.large.size)}`, () => app.navigate('emails', { min_size_mb: d.large.threshold_mb, sort: 'size' })),
    tile('tag', 'Promotions', num(d.promotions), 'catégorie Promotions (indexées)', () => app.navigate('emails', { category: 'CATEGORY_PROMOTIONS' })),
    tile('star', 'Suivis', num(d.starred.total), 'messages avec étoile', () => app.navigate('emails', { status: 'starred' })),
    tile('trash', 'Corbeille · Spam', `${num(d.trash.total)} · ${num(d.spam.total)}`, 'vidés automatiquement par Gmail après 30 j'),
    tile('hdd', 'Stockage des messages', bytes(d.size_indexed), 'taille cumulée indexée (quota Google non exposé par l’API)')));

  // Historique
  root.append(h('div', { class: 'card section' }, h('div', { class: 'card-head' }, h('h2', null, 'Dernières opérations'),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost sm', onclick: () => app.navigate('historique') }, 'Historique complet', icon('chevronRight')))),
  d.history.length ? h('div', null, d.history.map(historyRow))
    : h('div', { class: 'faint', style: { padding: '8px 4px' } }, 'Aucune opération effectuée pour le moment.'),
  h('div', { class: 'faint', style: { fontSize: '12px', marginTop: '10px' } }, `Dernière synchronisation : ${ago(d.last_sync)}.`)));
}
