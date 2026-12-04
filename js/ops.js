// Opérations partagées : confirmation + exécution des actions groupées, visionneuse, libellés, filtres.
import { h, clear, icon, api, toast, handleError, trackJob, modal, confirmDialog, promptDialog, drawer, menu,
  num, bytes, fullDate, plural, categoryTag, loading, linksOnDevice, openLinkDialog } from './core.js';

const KINDS = {
  archive: { verb: 'Archiver', icon: 'archive', done: 'archivé(s)',
    text: 'Les messages quittent la boîte de réception mais restent accessibles dans « Tous les messages ».' },
  trash: { verb: 'Mettre à la corbeille', icon: 'trash', done: 'placé(s) dans la corbeille', danger: true,
    text: 'Ils restent récupérables 30 jours dans la corbeille Gmail. Aucune suppression définitive n’est effectuée.' },
  spam: { verb: 'Signaler comme spam', icon: 'ban', done: 'signalé(s) comme spam', danger: true,
    text: 'Les messages sont déplacés dans le dossier Spam et Gmail apprend à filtrer cet expéditeur.' },
  read: { verb: 'Marquer comme lus', icon: 'mailOpen', done: 'marqué(s) comme lu(s)' },
  unread: { verb: 'Marquer comme non lus', icon: 'mail', done: 'marqué(s) comme non lu(s)' },
  unarchive: { verb: 'Remettre en boîte de réception', icon: 'inbox', done: 'remis en boîte de réception' },
  untrash: { verb: 'Restaurer', icon: 'undo', done: 'restauré(s)' },
  star: { verb: 'Ajouter une étoile', icon: 'star', done: 'suivi(s)' },
  unstar: { verb: 'Retirer l’étoile', icon: 'star', done: 'mis à jour' },
  label_add: { verb: 'Ajouter le libellé', icon: 'tag', done: 'libellé(s)' },
  label_remove: { verb: 'Retirer le libellé', icon: 'tag', done: 'mis à jour' },
};

export function requireRole(app, role) {
  if (app.hasRole(role)) return true;
  const titles = { gestion: 'Gestion (modification)', filtres: 'Filtres', envoi: 'Envoi' };
  modal({
    title: `Autorisation « ${titles[role] || role} » nécessaire`, iconName: 'key', tone: 'warn',
    text: 'Par sécurité, Gmail Manager se connecte d’abord en lecture seule. Cette opération demande une autorisation supplémentaire, accordée une seule fois depuis la page Comptes.',
    actions: [{ label: 'Plus tard', kind: 'ghost' }, { label: 'Ouvrir la page Comptes', kind: 'primary', onClick: () => app.navigate('comptes') }],
  });
  return false;
}

// Exécute une opération après confirmation. `target` : {ids} | {filter, exclude} | {group, exclude} | {senders, older_days}
export async function runAction(app, kind, target, { count, size, protectedCount = 0, params = {}, labelName = '',
  confirm = true, origin = '' } = {}) {
  if (!requireRole(app, 'gestion')) return null;
  const spec = KINDS[kind];
  const needConfirm = confirm && (spec.danger || kind === 'archive' || count > 25);
  if (needConfirm) {
    const body = h('div', { class: 'stack', style: { gap: '12px' } },
      h('div', { class: 'summary-box' },
        h('div', null, h('b', null, num(count)), h('span', null, 'messages concernés')),
        size !== undefined ? h('div', null, h('b', null, bytes(size)), h('span', null, 'taille cumulée')) : null,
        origin ? h('div', null, h('b', { style: { fontSize: '14px' } }, origin), h('span', null, 'origine')) : null),
      protectedCount ? h('div', { class: 'notice warn' }, icon('shield'),
        h('div', null, h('b', null, `${plural(protectedCount, 'message protégé est inclus', 'messages protégés sont inclus')} `),
          'dans votre sélection manuelle (facture, correspondant, pièce jointe…). Vérifiez avant de confirmer.')) : null,
      app.state.active?.demo ? h('div', { class: 'notice' }, icon('flask'), 'Mode démonstration : opération simulée sur la boîte fictive.') : null,
      h('div', { class: 'faint', style: { fontSize: '12.5px' } }, 'L’opération pourra être annulée depuis l’historique.'));
    const ok = await confirmDialog({ title: `${spec.verb}${labelName ? ` « ${labelName} »` : ''} : ${plural(count, 'message', 'messages')} ?`,
      text: spec.text, body, confirmLabel: spec.verb, danger: spec.danger, iconName: spec.icon });
    if (!ok) return null;
  }
  try {
    const { job } = await api('/api/actions', { method: 'POST', body: { kind, ...target, params, expected: target.ids ? undefined : count } });
    const result = await trackJob(job);
    if (result.status === 'done') {
      const r = result.result;
      const msg = `${plural(r.done, 'message', 'messages')} ${spec.done}${r.errors ? ` — ${r.errors} en échec : ${r.error_detail}` : ''}.`;
      toast(msg, r.errors ? 'warn' : 'good', 7000, r.journal ? { label: 'Annuler', onClick: () => undoEntry(r.journal) } : null);
    }
    return result;
  } catch (error) { handleError(error); return null; }
}

// Calcule à blanc le périmètre exact d'une opération (nombre, taille, messages protégés).
export const previewTarget = (kind, target) => api('/api/actions', { method: 'POST', body: { kind, ...target, dry_run: true } });

export async function undoEntry(entryId, after) {
  try {
    const { job } = await api(`/api/history/${entryId}/undo`, { method: 'POST' });
    const result = await trackJob(job);
    if (result.status === 'done') { toast(`Opération annulée (${plural(result.result.done, 'message', 'messages')}).`); after?.(); }
  } catch (error) { handleError(error); }
}

// Choix d'un libellé (existant ou nouveau).
export async function pickLabel(anchor, title = 'Ajouter un libellé') {
  const { labels } = await api('/api/labels');
  const user = labels.filter(l => l.type === 'user');
  return new Promise(resolve => {
    const items = [{ label: title }];
    for (const label of user) items.push({ text: label.name, icon: 'tag', onClick: () => resolve({ label_id: label.id, name: label.name }) });
    if (user.length) items.push('-');
    items.push({ text: 'Nouveau libellé…', icon: 'plus', onClick: async () => {
      const name = await promptDialog({ title: 'Nouveau libellé', label: 'Nom du libellé', placeholder: 'Ex. : Factures/2026', confirmLabel: 'Créer et appliquer' });
      resolve(name ? { label_name: name, name } : null);
    } });
    menu(anchor, items);
  });
}

// Création d'un filtre Gmail.
export function filterDialog(app, { from = '', subject = '', onDone } = {}) {
  if (!requireRole(app, 'filtres')) return;
  const fromInput = h('input', { class: 'input', value: from, placeholder: 'adresse@exemple.com ou domaine' });
  const subjInput = h('input', { class: 'input', value: subject, placeholder: 'Facultatif' });
  const queryInput = h('input', { class: 'input', placeholder: 'Facultatif — syntaxe de recherche Gmail' });
  const chk = (label, checked = false) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked }), label);
  const archive = chk('Ignorer la boîte de réception (archiver)', true);
  const read = chk('Marquer comme lu');
  const trash = chk('Supprimer (envoyer directement dans la corbeille)');
  const labelSelect = h('select', { class: 'input' }, h('option', { value: '' }, 'Aucun libellé'));
  api('/api/labels').then(({ labels }) => labels.filter(l => l.type === 'user').forEach(l => labelSelect.append(h('option', { value: l.id }, l.name)))).catch(() => {});
  modal({
    title: 'Créer un filtre Gmail', iconName: 'filter', wide: true,
    text: 'Le filtre est enregistré dans Gmail et s’appliquera aux futurs messages reçus, même lorsque Gmail Manager est fermé.',
    body: h('div', { class: 'stack', style: { gap: '14px' } },
      h('div', { class: 'form-grid' }, h('label', { class: 'field' }, h('span', null, 'De'), fromInput),
        h('label', { class: 'field' }, h('span', null, 'Objet contient'), subjInput),
        h('label', { class: 'field' }, h('span', null, 'Contient les mots'), queryInput)),
      h('div', { class: 'field' }, h('span', null, 'Actions'), h('div', { class: 'stack', style: { gap: '9px' } }, archive, read, trash,
        h('label', { class: 'row' }, h('span', { class: 'muted', style: { minWidth: '120px' } }, 'Appliquer le libellé'), labelSelect))),
      app.state.active?.demo ? h('div', { class: 'notice' }, icon('flask'), 'Mode démonstration : le filtre est enregistré dans la boîte fictive.') : null),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Créer le filtre', kind: 'primary', icon: 'filter', onClick: async () => {
      const action = { archive: archive.firstChild.checked, read: read.firstChild.checked, trash: trash.firstChild.checked, label_id: labelSelect.value || undefined };
      if (action.trash) {
        const ok = await confirmDialog({ title: 'Filtre de suppression', danger: true, confirmLabel: 'Créer quand même',
          text: 'Tous les futurs messages correspondants iront directement à la corbeille. Confirmez-vous ?' });
        if (!ok) return false;
      }
      await api('/api/filters', { method: 'POST', body: { criteria: { from: fromInput.value.trim(), subject: subjInput.value.trim(), query: queryInput.value.trim() }, action } });
      toast('Filtre créé dans Gmail.');
      onDone?.();
    } }],
  });
}

// Visionneuse de message (contenu chargé à la demande via l'API, jamais stocké).
export async function openMessage(app, id, { onChange } = {}) {
  const d = drawer({ title: 'Chargement…', body: loading(3) });
  let data;
  try { data = await api(`/api/messages/${id}`); } catch (error) { d.close(); handleError(error); return; }
  const remote = { on: false };
  const frame = h('iframe', { class: 'mail-frame', sandbox: '', referrerpolicy: 'no-referrer', title: 'Contenu du message' });
  const renderBody = () => {
    const csp = `default-src 'none'; img-src data: cid: ${remote.on ? 'https: http:' : ''}; style-src 'unsafe-inline'; font-src data:;`;
    const html = data.html || `<pre style="white-space:pre-wrap;font:14px/1.5 Segoe UI,Arial">${escapeHtml(data.text || '(Message vide)')}</pre>`;
    frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>body{margin:0;padding:12px;font-family:Segoe UI,Arial,sans-serif;word-wrap:break-word}img{max-width:100%;height:auto}</style>${html}`;
  };
  renderBody();
  const header = h('div', null,
    h('dl', { class: 'meta-grid' }, h('dt', null, 'De'), h('dd', null, data.from), h('dt', null, 'À'), h('dd', null, data.to),
      data.cc ? [h('dt', null, 'Cc'), h('dd', null, data.cc)] : null,
      h('dt', null, 'Date'), h('dd', null, fullDate(data.date)), h('dt', null, 'Taille'), h('dd', null, bytes(data.size))),
    h('div', { class: 'row wrap', style: { marginBottom: '12px' } },
      data.meta ? categoryTag(data.meta.category) : null,
      data.protected ? h('span', { class: 'badge good' }, icon('shield'), `Protégé : ${data.protected}`) : null,
      data.attachments.map(a => h('span', { class: 'badge' }, icon('clip'), `${a.name} · ${bytes(a.size)}`)),
      data.html ? h('label', { class: 'check', style: { marginLeft: 'auto', fontSize: '12.5px' } },
        h('input', { type: 'checkbox', onchange: e => { remote.on = e.target.checked; renderBody(); } }),
        'Afficher les images distantes') : null),
    !remote.on && data.html ? h('div', { class: 'faint', style: { fontSize: '12px', marginBottom: '10px' } },
      'Les images distantes (souvent des pixels de suivi) et les scripts sont bloqués. Les liens sont désactivés dans l’aperçu.') : null);
  d.panel.querySelector('h2').textContent = data.subject;
  clear(d.body, header, frame);
  const act = (kind, label, iconName, cls = '') => h('button', { class: `btn ${cls}`, onclick: async () => {
    const r = await runAction(app, kind, { ids: [id] }, { count: 1, confirm: false });
    if (r?.status === 'done') { onChange?.(); if (['trash', 'spam', 'archive'].includes(kind)) d.close(); }
  } }, icon(iconName), label);
  const unread = data.labels.includes('UNREAD');
  clear(d.foot,
    act('archive', 'Archiver', 'archive'), act('trash', 'Corbeille', 'trash', 'danger'),
    act(unread ? 'read' : 'unread', unread ? 'Marquer comme lu' : 'Marquer non lu', unread ? 'mailOpen' : 'mail'),
    h('button', { class: 'btn ghost', onclick: () => { d.close(); app.navigate('emails', { sender: data.meta?.email || '' }); } }, icon('users'), 'Messages de cet expéditeur'),
    h('span', { class: 'grow' }),
    h('button', { class: 'btn ghost', onclick: async () => {
      try {
        const r = await api(`/api/messages/${id}/open`, { method: 'POST', body: { thread_id: data.thread_id } });
        // Depuis le téléphone, rien ne s'ouvre sur le PC : le lien est proposé sur l'appareil.
        if (linksOnDevice && r.url) openLinkDialog({ title: 'Ouvrir dans Gmail', text: 'La conversation s’ouvrira dans Gmail sur cet appareil.', url: r.url, label: 'Ouvrir Gmail' });
      } catch (error) { handleError(error); }
    } }, icon('external'), 'Ouvrir dans Gmail'));
}

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
