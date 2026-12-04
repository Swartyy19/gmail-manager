// Historique des opérations (avec annulation) et bilans périodiques.
import { h, clear, icon, api, num, fullDate, loading, emptyState, handleError, toast, download, confirmDialog, plural } from '../core.js';
import { undoEntry } from '../ops.js';
import { ACTION_ICONS } from './dashboard.js';

export async function render(root, app, alive) {
  root.append(loading(3));
  const [{ entries }, report] = await Promise.all([api('/api/history'), api('/api/report', { query: { days: 30 } })]);
  if (!alive()) return;
  clear(root);

  // Bilan
  const reportCard = h('div', { class: 'card' });
  const drawReport = rep => {
    const seg = h('div', { class: 'seg' }, [7, 30, 90, 365].map(days => h('button', { class: rep.days === days ? 'on' : '', onclick: async () => {
      try { drawReport(await api('/api/report', { query: { days } })); } catch (error) { handleError(error); }
    } }, days === 365 ? '1 an' : `${days} j`)));
    const totalOps = rep.operations.reduce((a, o) => a + o.count, 0);
    clear(reportCard,
      h('div', { class: 'card-head' }, h('h2', null, 'Bilan du nettoyage'), h('span', { class: 'hint' }, `${num(rep.entries)} opération(s) sur la période`),
        h('div', { class: 'actions' }, seg)),
      h('div', { class: 'grid two' },
        h('div', null,
          h('div', { class: 'summary-box', style: { marginBottom: '14px' } },
            h('div', null, h('b', null, num(totalOps)), h('span', null, 'messages traités')),
            ...rep.operations.slice(0, 3).map(o => h('div', null, h('b', null, num(o.count)), h('span', null, o.name)))),
          h('pre', { class: 'report' }, rep.markdown)),
        h('div', { class: 'stack', style: { gap: '10px' } },
          h('div', { class: 'muted', style: { fontSize: '13px' } }, 'Le bilan récapitule les opérations effectuées, l’état actuel de la boîte et le potentiel de nettoyage restant. Il est généré localement.'),
          h('button', { class: 'btn primary', onclick: () => download(`bilan-gmail-manager-${new Date().toISOString().slice(0, 10)}.md`, rep.markdown) }, icon('download'), 'Télécharger (.md)'),
          h('button', { class: 'btn', onclick: async () => { await navigator.clipboard.writeText(rep.markdown); toast('Bilan copié dans le presse-papiers.'); } }, icon('copy'), 'Copier le texte'))));
  };
  drawReport(report);
  root.append(reportCard);

  // Journal
  const card = h('div', { class: 'card section' }, h('div', { class: 'card-head' }, h('h2', null, 'Journal des opérations'),
    h('span', { class: 'hint' }, 'conservé localement — aucun contenu d’e-mail n’y est enregistré')));
  root.append(card);
  if (!entries.length) { card.append(emptyState('history', 'Aucune opération', 'Les actions effectuées depuis Gmail Manager apparaîtront ici, avec la possibilité de les annuler.')); return; }
  card.append(h('div', { class: 'table-wrap' }, h('table', { class: 't' },
    h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Opération'), h('th', null, 'Origine'), h('th', { class: 'num' }, 'Messages'), h('th', null, 'Statut'), h('th', { class: 'right' }, ''))),
    h('tbody', null, entries.map(e => {
      const tone = e.status === 'Réussi' ? 'good' : e.status === 'Partiel' ? 'warn' : 'bad';
      const details = e.action === 'unsubscribe' && e.detail.results ? e.detail.results.map(r => `${r.email} : ${r.detail}`).join('\n') : '';
      return h('tr', null,
        h('td', { class: 'date' }, fullDate(e.created * 1000)),
        h('td', null, h('div', { class: 'row' }, icon(ACTION_ICONS[e.action] || 'history', 'faint'), h('span', { title: details }, e.title),
          e.undone ? h('span', { class: 'badge' }, 'Annulée') : null)),
        h('td', { class: 'muted' }, e.detail.origin || (e.action === 'unsubscribe' ? plural(e.detail.results?.length || 0, 'expéditeur', 'expéditeurs') : '—')),
        h('td', { class: 'num' }, e.count ? num(e.count) : '—'),
        h('td', null, h('span', { class: `badge ${tone}` }, e.status), e.detail.errors ? h('span', { class: 'faint', style: { marginLeft: '6px', fontSize: '12px' } }, `${e.detail.errors} échec(s)`) : null),
        h('td', { class: 'right' }, e.can_undo ? h('button', { class: 'btn sm', onclick: async () => {
          if (!await confirmDialog({ title: 'Annuler cette opération ?', text: `« ${e.title} » sur ${plural(e.count, 'message', 'messages')} sera inversée.`, confirmLabel: 'Annuler l’opération', iconName: 'undo' })) return;
          undoEntry(e.id, () => app.rerender());
        } }, icon('undo'), 'Annuler') : null));
    })))));
}
