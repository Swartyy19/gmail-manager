// Comptes : client OAuth, connexion de comptes, autorisations par usage, déconnexion.
import { h, clear, icon, api, ago, handleError, toast, modal, confirmDialog, trackJob, num, isRemote, isStandalone } from '../core.js';

export async function render(root, app) {
  const state = await app.refreshState();
  clear(root);
  const client = state.client;

  // Client OAuth
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' }, onchange: async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      await api('/api/oauth/client', { method: 'POST', body: { client: json } });
      toast('Client OAuth enregistré localement.');
      app.rerender();
    } catch (error) { handleError(error.message ? error : new Error('Fichier JSON illisible.')); }
    e.target.value = '';
  } });
  // Depuis le téléphone : la connexion Google et les autorisations se gèrent sur le PC (consentement dans son navigateur).
  const phoneNotice = () => h('div', { class: 'card' }, h('div', { class: 'row', style: { alignItems: 'flex-start' } }, icon('phone', 'faint'),
    h('div', { class: 'stack', style: { gap: '6px' } }, h('b', null, 'Connexion des comptes sur le PC'),
      h('span', { class: 'muted' }, 'Ajouter un compte, accorder une autorisation ou déconnecter se fait depuis Gmail Manager sur votre ordinateur. Ici, vous pouvez choisir le compte affiché.'))));
  root.append(isRemote ? phoneNotice() : isStandalone ? standaloneCards(app, state) : h('div', { class: 'grid two' },
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Connexion à Google'),
      client ? h('span', { class: 'badge good' }, icon('check'), 'Client OAuth configuré') : h('span', { class: 'badge warn' }, 'À configurer')),
    client ? h('div', { class: 'stack', style: { gap: '12px' } },
      h('div', { class: 'muted' }, `Projet Google Cloud : `, h('b', null, client.project || '—'), ` · identifiant ${client.client}`),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn primary', onclick: () => connect(app) }, icon('plus'), 'Ajouter un compte Gmail'),
        h('button', { class: 'btn ghost', onclick: () => fileInput.click() }, icon('upload'), 'Remplacer le fichier client'), fileInput))
      : h('div', { class: 'stack', style: { gap: '14px' } },
        h('p', { class: 'muted', style: { margin: 0 } }, 'Gmail Manager utilise votre propre « client OAuth » Google : gratuit, il garantit que vos données ne transitent par aucun serveur tiers. Configuration unique (5 minutes) :'),
        h('ol', { class: 'steps' },
          h('li', null, h('span', null, 'Ouvrez ', h('b', null, 'console.cloud.google.com'), ', créez (ou choisissez) un projet.')),
          h('li', null, h('span', null, 'Activez ', h('b', null, 'Gmail API'), ' (APIs et services › Bibliothèque).')),
          h('li', null, h('span', null, 'Écran de consentement OAuth : type ', h('b', null, 'Externe'), ', ajoutez votre adresse comme ', h('b', null, 'utilisateur test'), '.')),
          h('li', null, h('span', null, 'Identifiants › Créer › ', h('b', null, 'ID client OAuth › Application de bureau'), ', puis téléchargez le JSON.')),
          h('li', null, h('span', null, 'Importez ce fichier ci-dessous. Il reste sur votre ordinateur.'))),
        h('div', { class: 'row wrap' }, h('button', { class: 'btn primary', onclick: () => fileInput.click() }, icon('upload'), 'Importer le fichier JSON du client'), fileInput),
        h('div', { class: 'faint', style: { fontSize: '12px' } }, 'Le fichier client de la première version de Gmail Manager peut être réutilisé s’il s’agit d’un client « Application de bureau ». Les anciens jetons ne sont pas repris : une nouvelle autorisation est demandée.'))),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Sécurité')),
      h('div', { class: 'stack', style: { gap: '10px', fontSize: '13px' } },
        ...[['key', 'OAuth officiel de Google : votre mot de passe n’est jamais demandé ni connu de l’application.'],
          ['shieldCheck', 'Une autorisation par usage (lecture, gestion, filtres, envoi), demandée uniquement au besoin.'],
          ['hdd', 'Jetons chiffrés avec Windows (DPAPI), jamais écrits dans les journaux.'],
          ['trash', 'Aucune autorisation de suppression définitive n’est jamais demandée.'],
          ['logout', 'Déconnexion = révocation auprès de Google et effacement local.']]
          .map(([i, t]) => h('div', { class: 'row', style: { alignItems: 'flex-start' } }, icon(i, 'faint'), h('span', { class: 'muted' }, t)))))));

  // Comptes
  const list = h('div', { class: 'stack', style: { gap: '10px' } });
  root.append(h('div', { class: 'section' }, h('div', { class: 'card-head' }, h('h2', null, 'Comptes connectés'),
    h('div', { class: 'actions' }, !state.accounts.some(a => a.demo) ? h('button', { class: 'btn sm', onclick: openDemo(app) }, icon('flask'), 'Ajouter la démonstration') : null)), list));
  if (!state.accounts.length) list.append(h('div', { class: 'card faint' }, 'Aucun compte pour le moment.'));
  for (const account of state.accounts) {
    const active = state.active?.email === account.email;
    list.append(h('div', { class: 'card account-card', style: active ? { borderColor: 'rgba(139,123,255,.45)' } : {} },
      h('span', { class: 'avatar lg' }, account.demo ? 'D' : account.email[0]),
      h('div', { class: 'grow', style: { minWidth: 0 } },
        h('div', { class: 'row wrap' }, h('b', null, account.demo ? 'Démonstration (boîte fictive)' : account.email),
          active ? h('span', { class: 'badge accent' }, 'Actif') : null, account.demo ? h('span', { class: 'badge warn' }, 'Données fictives') : null),
        h('div', { class: 'roles', style: { marginTop: '8px' } }, Object.entries(state.roles).map(([role, info]) => {
          const granted = account.roles.includes(role);
          return h('span', { class: `badge ${granted ? 'good' : ''}`, title: info.detail }, icon(granted ? 'check' : 'key'), info.title,
            !granted && !account.demo && !isRemote ? h('button', { class: 'btn ghost sm', style: { height: '20px', padding: '0 6px', marginLeft: '2px' },
              onclick: () => authorize(app, account.email, role) }, 'Accorder') : null);
        }))),
      h('div', { class: 'row' },
        isStandalone && active && state.active?.auth_expired ? h('button', { class: 'btn sm primary', onclick: async e => {
          e.currentTarget.disabled = true;
          try { await api('/api/accounts/renew', { method: 'POST' }); } catch (error) { handleError(error); e.currentTarget.disabled = false; }
        } }, icon('key'), 'Renouveler la session') : null,
        !active ? h('button', { class: 'btn sm', onclick: async () => {
          try { await api('/api/accounts/select', { method: 'POST', body: { email: account.email } }); await app.refreshState(); app.rerender(); }
          catch (error) { handleError(error); }
        } }, 'Utiliser') : null,
        !isRemote ? h('button', { class: 'btn ghost sm', onclick: () => disconnect(app, account) }, icon('logout'), account.demo ? 'Retirer' : 'Déconnecter') : null)));
  }
  root.append(h('div', { class: 'card section' }, h('div', { class: 'card-head' }, h('h2', null, 'Autorisations disponibles')),
    h('div', { class: 'grid halves' }, Object.entries(state.roles).map(([, info]) => h('div', { class: 'row', style: { alignItems: 'flex-start' } },
      icon('key', 'faint'), h('div', null, h('b', null, info.title), h('div', { class: 'muted', style: { fontSize: '12.5px' } }, info.detail)))))));
}

// -- Version autonome (iPhone) : client OAuth « Application Web », connexion par redirection vers Google ----------
function copyRow(label, value) {
  return h('div', { class: 'stack', style: { gap: '4px' } }, h('span', { class: 'faint', style: { fontSize: '12px' } }, label),
    h('div', { class: 'row', style: { gap: '6px' } }, h('code', { class: 'mono grow', style: { wordBreak: 'break-all', fontSize: '12.5px' } }, value),
      h('button', { class: 'btn ghost sm icon', 'aria-label': `Copier : ${label}`, onclick: async () => {
        try { await navigator.clipboard.writeText(value); toast('Copié.'); } catch { toast('Copie impossible : sélectionnez le texte.', 'warn'); }
      } }, icon('copy'))));
}

function standaloneCards(app, state) {
  const input = h('input', { class: 'input', placeholder: '123456789-abc….apps.googleusercontent.com', autocomplete: 'off', autocapitalize: 'off', spellcheck: false });
  const saveClient = async () => {
    try { await api('/api/oauth/client', { method: 'POST', body: { client_id: input.value } }); toast('Identifiant client enregistré sur cet appareil.'); app.rerender(); }
    catch (error) { handleError(error); }
  };
  const setup = h('div', { class: 'stack', style: { gap: '14px' } },
    h('p', { class: 'muted', style: { margin: 0 } }, 'Cette version parle directement à Google depuis votre appareil, sans serveur. Elle utilise un client OAuth de type « Application Web » (gratuit, 5 minutes, dans le même projet Google Cloud que la version PC) :'),
    h('ol', { class: 'steps' },
      h('li', null, h('span', null, 'Sur ', h('b', null, 'console.cloud.google.com'), ', ouvrez le projet de Gmail Manager › ', h('b', null, 'Clients'), ' › ', h('b', null, 'Créer un client'), '.')),
      h('li', null, h('span', null, 'Type d’application : ', h('b', null, 'Application Web'), '.')),
      h('li', null, h('span', null, 'Ajoutez l’', h('b', null, 'origine JavaScript autorisée'), ' et l’', h('b', null, 'URI de redirection autorisé'), ' ci-dessous, à l’identique.')),
      h('li', null, h('span', null, 'Créez, puis copiez l’', h('b', null, 'ID client'), ' (il se termine par .apps.googleusercontent.com) et collez-le ici.'))),
    copyRow('Origine JavaScript autorisée', state.origin), copyRow('URI de redirection autorisé', state.redirect_uri),
    h('label', { class: 'field' }, h('span', null, 'ID client'), input),
    h('div', { class: 'row wrap' }, h('button', { class: 'btn primary', onclick: saveClient }, icon('check'), 'Enregistrer')));
  const ready = h('div', { class: 'stack', style: { gap: '12px' } },
    h('div', { class: 'muted' }, 'Client OAuth ', h('b', null, state.client?.project || ''), ` · identifiant ${state.client?.client || ''}`),
    h('div', { class: 'row wrap' }, h('button', { class: 'btn primary', onclick: () => connect(app) }, icon('plus'), 'Ajouter un compte Gmail')),
    h('details', null, h('summary', { class: 'faint', style: { cursor: 'pointer', fontSize: '12.5px' } }, 'Adresses déclarées dans la console Google'),
      h('div', { class: 'stack', style: { gap: '10px', marginTop: '10px' } }, copyRow('Origine JavaScript autorisée', state.origin), copyRow('URI de redirection autorisé', state.redirect_uri))));
  return h('div', { class: 'grid two' },
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Connexion à Google'),
      state.client ? h('span', { class: 'badge good' }, icon('check'), 'Client configuré') : h('span', { class: 'badge warn' }, 'À configurer')),
    state.client ? ready : setup),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Sécurité')),
      h('div', { class: 'stack', style: { gap: '10px', fontSize: '13px' } },
        ...[['key', 'OAuth officiel : votre mot de passe se saisit uniquement sur la page de Google, jamais dans l’application.'],
          ['shieldCheck', 'Une autorisation par usage (lecture, gestion, filtres, envoi), demandée uniquement au besoin.'],
          ['hdd', 'Index et jeton gardés dans le stockage local de cet appareil. Le jeton expire au bout d’environ 1 h.'],
          ['trash', 'Aucune autorisation de suppression définitive n’est jamais demandée.'],
          ['logout', 'Déconnexion = révocation auprès de Google et effacement des données de cet appareil.']]
          .map(([i, t]) => h('div', { class: 'row', style: { alignItems: 'flex-start' } }, icon(i, 'faint'), h('span', { class: 'muted' }, t))))));
}

function openDemo(app) {
  return async () => {
    try { await api('/api/accounts/demo', { method: 'POST' }); await app.refreshState(); app.navigate('tableau-de-bord'); app.startSync(); }
    catch (error) { handleError(error); }
  };
}

async function connect(app) {
  if (isStandalone) {
    modal({ title: 'Connexion à Google', iconName: 'key', text: 'Vous allez quitter l’application pour la page de Google : choisissez le compte, puis acceptez l’autorisation « Lecture ». Vous reviendrez ensuite automatiquement ici.',
      actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Continuer vers Google', kind: 'primary', onClick: () => api('/api/accounts/connect', { method: 'POST' }) }] });
    return;
  }
  modal({ title: 'Connexion à Google', iconName: 'key', text: 'Un onglet Google va s’ouvrir dans votre navigateur. Choisissez le compte, puis acceptez l’autorisation « Lecture ». Revenez ensuite ici.',
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Ouvrir Google', kind: 'primary', onClick: async () => {
      const { job } = await api('/api/accounts/connect', { method: 'POST' });
      trackJob(job, { onDone: async result => {
        toast(`Compte ${result.email} connecté.`);
        await app.refreshState(); app.navigate('tableau-de-bord'); app.startSync();
      } });
    } }] });
}

async function authorize(app, email, role) {
  const info = app.state.roles[role];
  const ok = await confirmDialog({ title: `Accorder « ${info.title} »`, iconName: 'key', confirmLabel: 'Ouvrir Google',
    text: `${info.detail} ${isStandalone ? 'Vous allez passer par la page de Google' : 'Un onglet Google va s’ouvrir'} : vérifiez qu’il s’agit bien de ${email}.` });
  if (!ok) return;
  if (isStandalone) {
    if (app.state.active?.email !== email) await api('/api/accounts/select', { method: 'POST', body: { email } }).catch(handleError);
    await api('/api/accounts/authorize', { method: 'POST', body: { role } }).catch(handleError);
    return;
  }
  try {
    const { job } = await api('/api/accounts/authorize', { method: 'POST', body: { role } });
    trackJob(job, { onDone: async () => { toast(`Autorisation « ${info.title} » accordée.`); await app.refreshState(); app.rerender(); } });
  } catch (error) { handleError(error); }
}

async function disconnect(app, account) {
  const purge = h('input', { type: 'checkbox', checked: true });
  const ok = await confirmDialog({
    title: account.demo ? 'Retirer la démonstration ?' : `Déconnecter ${account.email} ?`, danger: !account.demo, iconName: 'logout',
    confirmLabel: account.demo ? 'Retirer' : 'Déconnecter',
    text: account.demo ? 'La boîte fictive et son historique local seront effacés.' : isStandalone ? 'L’autorisation sera révoquée auprès de Google et le jeton effacé de cet appareil. Vos e-mails dans Gmail ne sont pas affectés.' : 'Les autorisations seront révoquées auprès de Google et les jetons effacés. Vos e-mails dans Gmail ne sont pas affectés.',
    body: account.demo ? null : h('label', { class: 'check' }, purge, 'Effacer aussi l’index local et l’historique de ce compte'),
  });
  if (!ok) return;
  try {
    await api('/api/accounts/disconnect', { method: 'POST', body: { email: account.email, purge: account.demo || purge.checked, revoke: !account.demo } });
    toast('Compte retiré.');
    await app.refreshState(); app.rerender();
  } catch (error) { handleError(error); }
}
