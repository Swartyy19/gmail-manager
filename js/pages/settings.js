// Paramètres : seuils de nettoyage, protections, confidentialité, données locales.
import { h, clear, icon, api, handleError, toast, confirmDialog, loading, isRemote, isStandalone } from '../core.js';

const THRESHOLDS = [
  ['promotions_days', 'Promotions obsolètes après (jours)', 1, 3650],
  ['newsletter_days', 'Newsletters non lues après (jours)', 1, 3650],
  ['commercial_days', 'Messages commerciaux anciens après (jours)', 7, 3650],
  ['large_mb', 'Seuil des messages volumineux (Mo)', 1, 50],
  ['notifications_min', 'Taille minimale d’une série de notifications', 2, 1000],
  ['notifications_keep', 'Notifications conservées par série', 0, 100],
  ['inactive_days', 'Période d’inactivité des expéditeurs (jours)', 14, 3650],
];

export async function render(root, app, alive) {
  if (isRemote) {
    root.append(h('div', { class: 'card' }, h('div', { class: 'row', style: { alignItems: 'flex-start' } }, icon('phone', 'faint'),
      h('div', { class: 'stack', style: { gap: '6px' } }, h('b', null, 'Paramètres modifiables sur le PC'),
        h('span', { class: 'muted' }, 'Par sécurité, les réglages, les comptes et l’appairage des appareils ne se modifient que depuis Gmail Manager sur votre ordinateur. Tout le reste fonctionne depuis ce téléphone.')))));
    return;
  }
  root.append(loading(3));
  const data = await api('/api/settings');
  if (!alive()) return;
  clear(root);
  const s = data.settings;
  const save = async (values, message = 'Paramètres enregistrés.') => {
    try { Object.assign(s, (await api('/api/settings', { method: 'POST', body: { settings: values } })).settings); toast(message); }
    catch (error) { handleError(error); }
  };

  // Seuils
  root.append(h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Nettoyage intelligent'), h('span', { class: 'hint' }, 'seuils des catégories')),
    h('div', { class: 'form-grid' }, THRESHOLDS.map(([key, label, min, max]) => h('label', { class: 'field' }, h('span', null, label),
      h('input', { class: 'input', type: 'number', min, max, value: s.thresholds[key], onchange: e => {
        const v = Math.max(min, Math.min(max, Number(e.target.value) || min));
        e.target.value = v; save({ thresholds: { ...s.thresholds, [key]: v } });
      } }))))));

  // Options
  const toggle = (key, label, hint) => h('div', { class: 'row', style: { justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--line)' } },
    h('div', null, h('div', null, label), h('div', { class: 'faint', style: { fontSize: '12px' } }, hint)),
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: s[key], onchange: e => save({ [key]: e.target.checked }) })));
  root.append(h('div', { class: 'card section' }, h('div', { class: 'card-head' }, h('h2', null, 'Protections et confidentialité')),
    toggle('protect_attachments', 'Protéger les messages avec pièce jointe', 'Ils ne sont jamais proposés au nettoyage (sauf dans « Messages volumineux », à examiner).'),
    toggle('protect_correspondents', 'Protéger les correspondants', 'Les expéditeurs auxquels vous avez déjà écrit sont considérés comme personnels.'),
    h('div', { class: 'row', style: { justifyContent: 'space-between', padding: '10px 0' } },
      h('div', null, h('div', null, 'Toujours protégés'), h('div', { class: 'faint', style: { fontSize: '12px' } }, 'Messages avec étoile, classés dans un libellé personnel, envoyés, expéditeurs « à conserver », transactions et codes de sécurité.')),
      h('span', { class: 'badge good' }, icon('shield'), 'Actif'))));

  if (!isStandalone) root.append(remoteCard()); // L'accès Tailscale ne concerne que la version PC

  // Termes protégés
  const terms = h('div', { class: 'stack', style: { gap: '16px' } });
  const drawTerms = () => clear(terms, Object.entries(s.protection).map(([family, list]) => {
    const input = h('input', { class: 'input', placeholder: 'Ajouter un terme…', style: { width: '200px', height: '28px' } });
    const add = () => {
      const value = input.value.trim();
      if (!value || list.includes(value)) return;
      s.protection[family] = [...list, value]; save({ protection: s.protection }, `« ${value} » protégé.`); drawTerms();
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    return h('div', null, h('div', { class: 'row', style: { marginBottom: '8px' } }, h('b', null, family), h('span', { class: 'faint' }, `${list.length} terme(s)`)),
      h('div', { class: 'row wrap', style: { gap: '6px' } }, list.map(term => h('span', { class: 'term-chip' }, term,
        h('button', { 'aria-label': `Retirer ${term}`, onclick: () => { s.protection[family] = list.filter(t => t !== term); save({ protection: s.protection }, `« ${term} » retiré.`); drawTerms(); } }, icon('x')))),
      input, h('button', { class: 'btn ghost sm', onclick: add }, icon('plus'))));
  }));
  drawTerms();
  root.append(h('div', { class: 'card section' }, h('div', { class: 'card-head' }, h('h2', null, 'Termes protégés'),
    h('span', { class: 'hint' }, 'recherchés dans l’objet, l’extrait et le nom de l’expéditeur (sans tenir compte des accents)'),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost sm', onclick: async () => {
      if (!await confirmDialog({ title: 'Rétablir les termes par défaut ?', text: 'Vos ajouts et retraits seront perdus.', confirmLabel: 'Rétablir' })) return;
      s.protection = JSON.parse(JSON.stringify(data.default_protection)); await save({ protection: s.protection }, 'Termes par défaut rétablis.'); drawTerms();
    } }, icon('undo'), 'Valeurs par défaut'))), terms));

  // Données
  root.append(h('div', { class: 'card section' }, h('div', { class: 'card-head' }, h('h2', null, 'Données locales')),
    h('div', { class: 'stack', style: { gap: '12px' } },
      h('div', { class: 'muted' }, isStandalone ? 'Index, journal et jeton Google sont stockés dans : ' : 'Index, journal et jetons chiffrés sont stockés dans : ', h('span', { class: 'mono' }, data.data_dir)),
      h('div', { class: 'faint', style: { fontSize: '12.5px' } }, 'L’index contient les métadonnées (expéditeur, objet, extrait, libellés, taille), jamais le corps des messages ni les pièces jointes. Le contenu d’un message est lu à la demande lors de son ouverture, puis oublié.'),
      app.state.active ? h('div', { class: 'row wrap' },
        h('button', { class: 'btn', onclick: async () => {
          if (!await confirmDialog({ title: 'Resynchronisation complète ?', text: 'Gmail Manager refait l’inventaire de toute la boîte. Seuls les messages absents de l’index sont relus. Utile si l’index semble incomplet.', confirmLabel: 'Lancer' })) return;
          app.startSync(true);
        } }, icon('refresh'), 'Resynchronisation complète'),
        isStandalone ? h('button', { class: 'btn danger', onclick: async () => {
          if (!await confirmDialog({ title: 'Effacer les données de cet appareil ?', danger: true, confirmLabel: 'Tout effacer',
            text: 'Index, historique, règles et jetons de cet appareil seront effacés et les autorisations Google révoquées. Vos e-mails dans Gmail ne sont pas touchés.' })) return;
          try { await api('/api/storage/erase', { method: 'POST' }); toast('Données de cet appareil effacées.'); await app.refreshState(); app.navigate('tableau-de-bord'); }
          catch (error) { handleError(error); }
        } }, icon('trash'), 'Effacer les données de cet appareil') : null) : null)));
}

// ---------- Accès depuis le téléphone (Tailscale) ----------
function remoteCard() {
  const body = h('div', { class: 'stack', style: { gap: '14px' } }, loading(2));
  const card = h('div', { class: 'card section' }, h('div', { class: 'card-head' }, h('h2', null, 'Accès depuis le téléphone'),
    h('span', { class: 'hint' }, 'via Tailscale, réseau privé chiffré')), body);

  const step = (n, title, text) => h('li', null, h('span', null, h('b', null, title), ' ', text));
  const draw = (st) => {
    const ts = st.tailscale;
    const ready = ts.installed && ts.running && ts.ip;
    const sw = h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: st.enabled && st.active, disabled: !ready && !st.enabled,
      onchange: async e => {
        e.target.disabled = true;
        try { draw(await api('/api/remote', { method: 'POST', body: { enabled: e.target.checked } })); toast(e.target.checked ? 'Accès téléphone activé.' : 'Accès téléphone désactivé.'); }
        catch (error) { handleError(error); refresh(); }
      } }));
    const tsBadge = ready ? h('span', { class: 'badge good' }, icon('check'), `Tailscale connecté · ${ts.ip}`)
      : h('span', { class: 'badge warn' }, icon('alert'), ts.installed ? 'Tailscale non connecté' : 'Tailscale non installé');
    const parts = [
      h('div', { class: 'row', style: { justifyContent: 'space-between', gap: '16px' } },
        h('div', null, h('div', null, 'Autoriser l’accès depuis mon téléphone'),
          h('div', { class: 'faint', style: { fontSize: '12px' } }, 'Écoute uniquement sur l’adresse Tailscale de ce PC : ni le Wi-Fi local, ni Internet. Le PC doit rester allumé, Gmail Manager ouvert.')),
        sw),
      h('div', { class: 'row wrap' }, tsBadge),
    ];
    if (st.error) parts.push(h('div', { class: 'notice warn' }, icon('alert'), st.error));
    if (!ready) {
      parts.push(h('ol', { class: 'steps' },
        step(1, 'Sur ce PC :', 'installez Tailscale depuis tailscale.com/download, puis connectez-vous (compte gratuit).'),
        step(2, 'Sur le téléphone :', 'installez l’application Tailscale (Play Store ou App Store) et connectez-vous avec le même compte.'),
        step(3, 'Ici :', 'cliquez sur « Vérifier » puis activez l’accès : un QR code apparaîtra.')),
        h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: refresh }, icon('refresh'), 'Vérifier')));
    }
    if (st.active && st.qr_svg) {
      const qr = h('img', { class: 'qr', alt: 'QR code d’appairage du téléphone', src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(st.qr_svg) });
      parts.push(h('div', { class: 'pairing' }, qr,
        h('div', { class: 'stack', style: { gap: '8px' } },
          h('b', null, 'Appairer le téléphone'),
          h('ol', { class: 'steps' },
            step(1, 'Tailscale activé', 'sur le téléphone.'),
            step(2, 'Scannez ce QR code', 'avec l’appareil photo : Gmail Manager s’ouvre dans le navigateur.'),
            step(3, 'Ajoutez-le à l’écran d’accueil', '(menu du navigateur › « Ajouter à l’écran d’accueil »).')),
          h('div', { class: 'faint', style: { fontSize: '12px' } }, 'Ce QR code contient la clé d’accès de vos appareils : ne le partagez pas. Adresse : ', h('span', { class: 'mono' }, st.url)),
          h('div', { class: 'row wrap' },
            h('button', { class: 'btn ghost sm', onclick: async () => {
              if (!await confirmDialog({ title: 'Révoquer les téléphones appairés ?', tone: 'warn', iconName: 'key',
                text: 'Une nouvelle clé est générée : chaque téléphone devra scanner le nouveau QR code. À faire en cas de perte ou de vol.', confirmLabel: 'Révoquer' })) return;
              try { draw(await api('/api/remote/revoke', { method: 'POST', body: {} })); toast('Ancienne clé révoquée.'); } catch (error) { handleError(error); }
            } }, icon('ban'), 'Révoquer les appareils')))));
    }
    clear(body, parts);
  };
  async function refresh() {
    try { draw(await api('/api/remote', { query: { pairing: 1 } })); } catch (error) { clear(body, h('div', { class: 'notice bad' }, icon('alert'), error.message)); }
  }
  refresh();
  return card;
}
