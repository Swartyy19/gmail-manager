// Abonnements et newsletters : détection des mécanismes, désabonnement individuel ou groupé, suivi honnête du résultat.
import { h, clear, icon, api, num, bytes, date, ago, debounce, emptyState, loading, handleError, toast, modal, confirmDialog,
  trackJob, plural, initials, menu, openLinkDialog } from '../core.js';
import { runAction, requireRole, filterDialog, previewTarget } from '../ops.js';
import { tileStat, avatarStyle } from './senders.js';

const STATES = {
  requested: ['info', 'Demande envoyée', 'clock'],
  quiet: ['good', 'Plus d’envois', 'check'],
  still_sending: ['bad', 'Envois persistants', 'alert'],
  failed: ['bad', 'Refusée', 'x'],
  error: ['bad', 'Erreur', 'alert'],
  manual_opened: ['warn', 'Lien ouvert', 'external'],
  manual: ['warn', 'Action manuelle', 'external'],
  skipped: ['bad', 'Non tenté (spam)', 'ban'],
  none: ['', 'Aucun mécanisme', 'info'],
};
const METHOD_TONE = { 'one-click': 'good', mailto: 'good', 'one-click-unverified': 'warn', web: 'warn', 'web-insecure': 'warn',
  'mailto-unverified': 'warn', spam: 'bad', none: '' };

export async function render(root, app, alive) {
  root.append(loading(4));
  const { subscriptions } = await api('/api/subscriptions');
  if (!alive()) return;
  clear(root);
  const preselect = (app.params.selection || '').split(',').filter(Boolean);
  const state = { q: '', tab: 'all', selected: new Set(preselect.filter(e => subscriptions.some(s => s.email === e))) };

  root.append(h('div', { class: 'notice', style: { marginBottom: '16px' } }, icon('shieldCheck'), h('div', null,
    h('b', null, 'Désabonnement prudent. '),
    'Seuls les liens « one-click » (RFC 8058) authentifiés par Gmail (DKIM/DMARC) sont exécutés automatiquement, sans suivre de redirection ni ouvrir de page. ',
    'Un désabonnement n’est jamais affiché comme « confirmé » : Gmail Manager vérifie ensuite si l’expéditeur continue d’écrire (délai légal de 48 h). ',
    'Les spams probables ne sont jamais désabonnés — cela confirmerait votre adresse — mais signalés.')));

  if (!subscriptions.length) {
    root.append(h('div', { class: 'card' }, emptyState('newspaper', 'Aucun abonnement détecté', 'Aucun message indexé ne comporte d’en-tête de désabonnement.')));
    return;
  }
  const isAuto = s => s.unsub.auto;
  const isManual = s => ['one-click-unverified', 'web', 'web-insecure', 'mailto-unverified'].includes(s.unsub.method);
  const done = s => s.status && ['requested', 'quiet', 'still_sending', 'manual_opened'].includes(s.status.state);
  const counts = { all: subscriptions.length, auto: subscriptions.filter(isAuto).length, manual: subscriptions.filter(isManual).length,
    spam: subscriptions.filter(s => s.unsub.method === 'spam').length, done: subscriptions.filter(done).length };

  root.append(h('div', { class: 'grid tiles', style: { marginBottom: '16px' } },
    tileStat('newspaper', 'Abonnements détectés', num(counts.all), `${num(subscriptions.reduce((a, s) => a + s.count, 0))} messages`),
    tileStat('zap', 'Désabonnement automatique', num(counts.auto), 'one-click authentifié ou e-mail'),
    tileStat('external', 'Désabonnement manuel', num(counts.manual), 'page web à ouvrir vous-même'),
    tileStat('ban', 'Spams probables', num(counts.spam), 'à signaler, pas à désabonner'),
    tileStat('clock', 'Demandes suivies', num(counts.done), 'résultat vérifié dans le temps')));

  const search = h('input', { class: 'input', type: 'search', placeholder: 'Rechercher un abonnement…' });
  search.addEventListener('input', debounce(() => { state.q = search.value.trim().toLowerCase(); draw(); }, 200));
  const tabs = h('div', { class: 'seg' }, [['all', 'Tous'], ['auto', 'Automatiques'], ['manual', 'Manuels'], ['spam', 'Spam'], ['done', 'Suivis']]
    .map(([key, label]) => h('button', { class: key === state.tab ? 'on' : '', onclick: e => {
      state.tab = key; e.currentTarget.parentNode.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); draw();
    } }, `${label} (${num(counts[key])})`)));
  const selBar = h('div');
  const holder = h('div');
  root.append(h('div', { class: 'toolbar' }, h('div', { class: 'search grow', style: { minWidth: '240px' } }, icon('search'), search), tabs), selBar, holder);

  const list = () => subscriptions.filter(s => (state.tab === 'all' || (state.tab === 'auto' && isAuto(s)) || (state.tab === 'manual' && isManual(s))
    || (state.tab === 'spam' && s.unsub.method === 'spam') || (state.tab === 'done' && done(s)))
    && (!state.q || `${s.email} ${s.name}`.toLowerCase().includes(state.q)));

  async function reloadData() {
    const fresh = await api('/api/subscriptions');
    subscriptions.splice(0, subscriptions.length, ...fresh.subscriptions);
    draw();
  }

  async function unsubscribe(emails) {
    const chosen = subscriptions.filter(s => emails.includes(s.email));
    const auto = chosen.filter(isAuto), manual = chosen.filter(s => !isAuto(s) && s.unsub.method !== 'spam'), spam = chosen.filter(s => s.unsub.method === 'spam');
    const needsSend = auto.some(s => s.unsub.method === 'mailto') && !app.hasRole('envoi');
    const after = h('select', { class: 'input' }, h('option', { value: 'none' }, 'Ne rien faire'),
      h('option', { value: 'archive' }, 'Archiver leurs messages'), h('option', { value: 'trash' }, 'Mettre leurs messages à la corbeille'));
    const ok = await new Promise(resolve => modal({
      title: `Se désabonner de ${plural(chosen.length, 'expéditeur', 'expéditeurs')}`, iconName: 'userMinus',
      text: 'Chaque tentative est exécutée une seule fois, et son résultat réel est affiché.',
      body: h('div', { class: 'stack', style: { gap: '12px' } },
        h('div', { class: 'summary-box' },
          h('div', null, h('b', null, num(auto.length)), h('span', null, 'automatiques')),
          h('div', null, h('b', null, num(manual.length)), h('span', null, 'manuels (ignorés)')),
          h('div', null, h('b', null, num(spam.length)), h('span', null, 'spams (ignorés)'))),
        needsSend ? h('div', { class: 'notice warn' }, icon('key'), h('div', null, 'Certains désabonnements se font par e-mail : l’autorisation « Envoi » est nécessaire (page Comptes). Sans elle, ils seront signalés comme manuels.')) : null,
        h('label', { class: 'field' }, h('span', null, 'Après une demande acceptée'), after,
          h('small', null, 'Les messages protégés (factures, correspondants, pièces jointes…) ne sont jamais concernés.')),
        app.state.active?.demo ? h('div', { class: 'notice' }, icon('flask'), 'Mode démonstration : aucune requête réseau, résultats simulés.') : null),
      onClose: v => resolve(v),
      actions: [{ label: 'Annuler', kind: 'ghost', value: false }, { label: `Lancer ${auto.length ? `(${auto.length})` : ''}`, kind: 'primary', value: true }],
    }));
    if (!ok) return;
    if (!auto.length) { toast('Aucun expéditeur sélectionné ne permet un désabonnement automatique.', 'warn'); return; }
    if (after.value !== 'none' && !requireRole(app, 'gestion')) return;
    try {
      const { job } = await api('/api/unsubscribe', { method: 'POST', body: { emails: auto.map(s => s.email), cleanup: after.value } });
      const result = await trackJob(job);
      if (result.status === 'done') showResults(result.result.results);
      state.selected.clear();
      reloadData();
    } catch (error) { handleError(error); }
  }

  function showResults(results) {
    modal({
      title: 'Résultat des désabonnements', iconName: 'userMinus', wide: true,
      text: 'Une demande acceptée par le serveur sera vérifiée automatiquement : Gmail Manager signalera tout nouvel envoi après 48 h.',
      body: h('div', { class: 'result-list' }, results.map(r => {
        const [tone, label, iconName] = STATES[r.state] || STATES.none;
        return h('div', { class: 'result-item' }, h('span', { class: `badge ${tone}` }, icon(iconName), label),
          h('div', { class: 'grow' }, h('b', null, r.email), h('div', { class: 'muted' }, r.detail),
            r.cleaned ? h('div', { class: 'faint' }, `${plural(r.cleaned, 'message traité', 'messages traités')} après la demande.`) : null));
      })),
      actions: [{ label: 'Fermer', kind: 'primary' }],
    });
  }

  async function openManual(s) {
    const ok = await confirmDialog({ title: 'Ouvrir la page de désabonnement ?', iconName: 'external', tone: 'warn',
      text: `Le lien s’ouvrira dans votre navigateur${s.unsub.host ? ` (${s.unsub.host})` : ''}. Terminez la procédure sur le site. Ne saisissez jamais votre mot de passe Google sur une page de désabonnement.`,
      body: s.unsub.warning ? h('div', { class: 'notice warn' }, icon('alert'), s.unsub.warning) : null, confirmLabel: 'Ouvrir le lien' });
    if (!ok) return;
    try {
      const r = await api('/api/unsubscribe/manual', { method: 'POST', body: { email: s.email } });
      if (r.url) {
        openLinkDialog({ title: 'Page de désabonnement', url: r.url, label: 'Ouvrir la page',
          text: 'Touchez le bouton pour ouvrir la page sur ce téléphone, puis terminez la procédure sur le site. Ne saisissez jamais votre mot de passe Google.' });
      } else {
        toast(r.opened ? 'Lien ouvert dans votre navigateur.' : r.detail, r.opened ? 'good' : 'info');
      }
      reloadData();
    } catch (error) { handleError(error); }
  }

  async function reportSpam(emails) {
    const target = { senders: emails, include_protected: false };
    try {
      const preview = await previewTarget('spam', target);
      if (!preview.count) { toast('Aucun message à signaler.', 'info'); return; }
      const r = await runAction(app, 'spam', target, { count: preview.count, size: preview.size, origin: 'Signalement de spam' });
      if (r?.status === 'done') reloadData();
    } catch (error) { handleError(error); }
  }

  function rowAction(s) {
    if (isAuto(s)) return h('button', { class: 'btn sm primary', onclick: e => { e.stopPropagation(); unsubscribe([s.email]); } }, icon('userMinus'), 'Se désabonner');
    if (isManual(s)) return h('button', { class: 'btn sm', onclick: e => { e.stopPropagation(); openManual(s); } }, icon('external'), 'Ouvrir le lien');
    if (s.unsub.method === 'spam') return h('button', { class: 'btn sm danger', onclick: e => { e.stopPropagation(); reportSpam([s.email]); } }, icon('ban'), 'Signaler');
    return h('span', { class: 'faint' }, '—');
  }

  function drawSelection() {
    const emails = [...state.selected];
    if (!emails.length) { clear(selBar); return; }
    const chosen = subscriptions.filter(s => state.selected.has(s.email));
    clear(selBar, h('div', { class: 'selection-bar' },
      h('span', { class: 'sel-count' }, plural(emails.length, 'abonnement sélectionné', 'abonnements sélectionnés')),
      h('span', { class: 'faint' }, `${chosen.filter(isAuto).length} automatique(s)`), h('span', { class: 'grow' }),
      h('button', { class: 'btn sm primary', onclick: () => unsubscribe(emails) }, icon('userMinus'), 'Se désabonner'),
      chosen.some(s => s.unsub.method === 'spam') ? h('button', { class: 'btn sm danger', onclick: () => reportSpam(chosen.filter(s => s.unsub.method === 'spam').map(s => s.email)) }, icon('ban'), 'Signaler les spams') : null,
      h('button', { class: 'btn sm', onclick: () => app.navigate('emails', { sender: emails.join(',') }) }, icon('mail'), 'Voir les messages'),
      h('button', { class: 'btn ghost sm icon', title: 'Désélectionner', onclick: () => { state.selected.clear(); draw(); } }, icon('x'))));
  }

  function draw() {
    const rows = list();
    if (!rows.length) { clear(holder, h('div', { class: 'card' }, emptyState('newspaper', 'Aucun résultat', 'Aucun abonnement dans cette vue.'))); drawSelection(); return; }
    const all = h('input', { type: 'checkbox', 'aria-label': 'Tout sélectionner' });
    const n = rows.filter(s => state.selected.has(s.email)).length;
    all.checked = n === rows.length; all.indeterminate = n > 0 && n < rows.length;
    all.addEventListener('change', () => { rows.forEach(s => (all.checked ? state.selected.add(s.email) : state.selected.delete(s.email))); draw(); });
    clear(holder, h('div', { class: 'table-wrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', { class: 'cb' }, all), h('th', null, 'Expéditeur'), h('th', { class: 'num' }, 'Messages'),
        h('th', { class: 'num' }, 'Non lus'), h('th', { class: 'num hide-sm' }, 'Fréquence'), h('th', null, 'Dernier'),
        h('th', null, 'Méthode'), h('th', null, 'Statut'), h('th', { class: 'right' }, 'Action'), h('th'))),
      h('tbody', null, rows.map(s => {
        const st = s.status ? STATES[s.status.state] || STATES.none : null;
        const unreadPct = s.count ? Math.round((s.unread / s.count) * 100) : 0;
        return h('tr', { class: state.selected.has(s.email) ? 'selected' : '' },
          h('td', { class: 'cb' }, h('input', { type: 'checkbox', checked: state.selected.has(s.email),
            onchange: e => { e.target.checked ? state.selected.add(s.email) : state.selected.delete(s.email); draw(); } })),
          h('td', null, h('div', { class: 'sender-cell' }, h('span', { class: 'avatar sm', style: avatarStyle(s.email) }, initials(s.name)),
            h('div', { style: { minWidth: 0 } }, h('div', { class: 'nm' }, s.name || s.email), h('div', { class: 'ad' }, s.email)))),
          h('td', { class: 'num' }, num(s.count)),
          h('td', { class: 'num' }, h('span', { class: unreadPct >= 90 ? '' : 'muted' }, `${unreadPct} %`)),
          h('td', { class: 'num hide-sm muted' }, `${String(s.per_month).replace('.', ',')} / mois`),
          h('td', { class: 'date' }, date(s.last)),
          h('td', null, h('span', { class: `badge ${METHOD_TONE[s.unsub.method]}`, title: [s.unsub.host, s.unsub.warning].filter(Boolean).join(' — ') }, s.method_label)),
          h('td', null, st ? h('span', { class: `badge ${st[0]}`, title: s.status.detail }, icon(st[2]), st[1]) : h('span', { class: 'faint' }, '—'),
            s.status ? h('div', { class: 'faint', style: { fontSize: '11.5px', marginTop: '3px' } }, ago(s.status.requested_at)) : null),
          h('td', { class: 'right' }, rowAction(s)),
          h('td', { class: 'right' }, h('button', { class: 'btn ghost sm icon', 'aria-label': 'Plus', onclick: e => menu(e.currentTarget, [
            { text: 'Voir les messages', icon: 'mail', onClick: () => app.navigate('emails', { sender: s.email }) },
            isManual(s) || isAuto(s) ? { text: 'Ouvrir le lien manuellement…', icon: 'external', onClick: () => openManual(s) } : null,
            { text: 'Signaler comme spam…', icon: 'ban', onClick: () => reportSpam([s.email]) },
            { text: 'Créer un filtre Gmail…', icon: 'filter', onClick: () => filterDialog(app, { from: s.email }) },
          ].filter(Boolean)) }, icon('more'))));
      })))));
    drawSelection();
  }
  draw();
  if (preselect.length && state.selected.size) holder.scrollIntoView({ behavior: 'smooth' });
}
