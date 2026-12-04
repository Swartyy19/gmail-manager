// Désabonnement : détection des mécanismes et exécution prudente (portage de gmail_manager/unsubscribe.py).
// - One-click RFC 8058 seulement si Gmail a validé l'authentification et si DKIM couvre les deux en-têtes.
// - Jamais de GET automatique ni de lien web ouvert sans geste de l'utilisateur.
// - Spam probable : aucun désabonnement (cela confirmerait l'adresse).
// - Un désabonnement n'est jamais déclaré « confirmé ».

export const DAY = 86400;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const METHOD_LABELS = {
  'one-click': 'Automatique (one-click)',
  mailto: 'Automatique (e-mail)',
  'one-click-unverified': 'Lien one-click non authentifié',
  web: 'Page web (manuel)',
  'web-insecure': 'Lien non sécurisé (manuel)',
  'mailto-unverified': 'E-mail non authentifié (manuel)',
  spam: 'Spam probable — signaler',
  none: 'Aucun mécanisme',
};
const FORBIDDEN_TLD = ['.localhost', '.local', '.internal', '.invalid', '.test', '.onion', '.home', '.example', '.lan', '.corp'];

export function permittedHost(host, demo = false) {
  if (demo && host.endsWith('.example')) return HOST.test(host); // Domaines fictifs de la démonstration
  return host.length <= 253 && HOST.test(host) && !FORBIDDEN_TLD.some(t => host.endsWith(t));
}

/** Valide une URL HTTPS one-click. Retourne [hôte, url] ou null. */
export function httpsDestination(url, demo = false) {
  if (url.length > 4000 || url.includes('\\') || url.includes('#') || [...url].some(c => c.charCodeAt(0) < 33 || c.charCodeAt(0) > 126)
    || !url.startsWith('https://')) return null;
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  const host = parsed.hostname.toLowerCase();
  if (!permittedHost(host, demo) || parsed.host.toLowerCase() !== host || !parsed.pathname.startsWith('/')
    || parsed.username || parsed.password) return null;
  return [host, url];
}

export function parseHeader(header) {
  const uris = [...(header || '').matchAll(/<([^<>]+)>/g)].map(m => m[1].trim());
  return [uris.filter(u => u.toLowerCase().startsWith('https://')),
    uris.filter(u => u.toLowerCase().startsWith('http://')),
    uris.filter(u => u.toLowerCase().startsWith('mailto:'))];
}

export function mailtoParts(uri) {
  let address = '', query = {};
  try {
    const parsed = new URL(uri);
    address = decodeURIComponent(parsed.pathname).trim();
    for (const [k, v] of parsed.searchParams) if (!(k.toLowerCase() in query)) query[k.toLowerCase()] = v;
  } catch { /* adresse illisible */ }
  return [address, (query.subject || 'unsubscribe').slice(0, 200), (query.body || 'unsubscribe').slice(0, 1000)];
}

export function sameSite(host, domain) {
  host = host.toLowerCase(); domain = domain.toLowerCase();
  const base = domain.split('.').slice(-2).join('.');
  return host === domain || host.endsWith('.' + domain) || host.endsWith('.' + base) || host === base;
}

const hostOf = url => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };

/** Décrit le mécanisme de désabonnement disponible pour un message représentatif. */
export function analyze(row, spam = false, demo = false) {
  const [https, http, mailto] = parseHeader(row.list_unsub || '');
  const oneClick = (row.list_unsub_post || '').replace(/ /g, '').toLowerCase() === 'list-unsubscribe=one-click';
  const authenticated = row.auth === 'pass';
  const domain = row.sender_domain || '';
  const info = { method: 'none', auto: false, host: '', manual_url: '', mailto: '', warning: '' };
  if (spam) {
    return { ...info, method: 'spam', warning: 'Authentification en échec ou message classé spam : se désabonner '
      + 'confirmerait la validité de votre adresse. Signalez plutôt comme spam.' };
  }
  const destination = https.length === 1 ? httpsDestination(https[0], demo) : null;
  if (oneClick && destination && authenticated && row.dkim_covers) {
    Object.assign(info, { method: 'one-click', auto: true, host: destination[0] });
    if (!sameSite(destination[0], domain)) info.warning = `Requête envoyée au prestataire d'envoi ${destination[0]}.`;
    return info;
  }
  if (mailto.length) {
    const address = mailtoParts(mailto[0])[0];
    if (authenticated && address.includes('@')) return { ...info, method: 'mailto', auto: true, mailto: address };
  }
  if (https.length) {
    const host = hostOf(https[0]);
    Object.assign(info, { method: oneClick ? 'one-click-unverified' : 'web', manual_url: https[0], host });
    if (oneClick) info.warning = 'Lien one-click présent mais authentification DKIM non démontrée : ouverture manuelle.';
    if (!sameSite(host, domain)) info.warning = (info.warning ? info.warning + ' ' : '') + `Le lien mène à ${host}, différent du domaine expéditeur.`;
    return info;
  }
  if (http.length) return { ...info, method: 'web-insecure', manual_url: http[0], host: hostOf(http[0]), warning: 'Lien HTTP non chiffré.' };
  if (mailto.length) {
    return { ...info, method: 'mailto-unverified', mailto: mailtoParts(mailto[0])[0], warning: 'Expéditeur non authentifié : envoi manuel déconseillé.' };
  }
  return info;
}

/**
 * Envoi one-click depuis le navigateur. Le navigateur n'autorise pas la lecture de la réponse d'un autre site
 * (requête « no-cors ») : on sait que la requête est partie, pas ce que le serveur a répondu. Le statut reste
 * donc « demandé », jamais « confirmé ». Aucun cookie, aucune redirection suivie, aucun référent.
 */
export async function sendOneClick(url) {
  const destination = httpsDestination(url);
  if (!destination) return ['failed', 'Lien de désabonnement invalide.'];
  const host = destination[0];
  try {
    const response = await fetch(url, {
      method: 'POST', mode: 'no-cors', credentials: 'omit', redirect: 'manual', referrerPolicy: 'no-referrer', cache: 'no-store',
      body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }),
    });
    if (response.type === 'opaqueredirect') return ['manual', `${host} répond par une redirection (non suivie) : utilisez le lien manuellement.`];
    return ['requested', `Requête envoyée à ${host}. Le navigateur ne permet pas de lire sa réponse : le désabonnement sera présumé `
      + 'effectif si aucun nouvel envoi n’arrive après 48 h.'];
  } catch {
    return ['error', `Connexion impossible avec ${host}.`];
  }
}

const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const utf8 = text => new TextEncoder().encode(text);
const encodeWord = text => (/^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${btoa(String.fromCharCode(...utf8(text)))}?=`);

/** Construit l'e-mail de désabonnement (format RFC 5322, encodé pour messages.send). */
export function buildMailto(uri, account) {
  const [address, subject, body] = mailtoParts(uri);
  const clean = v => v.replace(/[\r\n]/g, ' ');
  const lines = [`To: ${clean(address)}`, `From: ${clean(account)}`, `Subject: ${encodeWord(clean(subject))}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    btoa(String.fromCharCode(...utf8(body)))];
  return [address, b64url(utf8(lines.join('\r\n')))];
}

/** Réévalue un désabonnement demandé à partir des messages reçus depuis. */
export function followUp(record, senderDates, now = Date.now() / 1000) {
  if (!['requested', 'quiet', 'still_sending'].includes(record.status)) return [record.status, record.detail];
  const requested = record.requested_at;
  const later = senderDates.filter(d => d / 1000 > requested + 2 * DAY);
  if (later.length) return ['still_sending', `${later.length} message(s) reçu(s) plus de 48 h après la demande.`];
  if (now - requested > 7 * DAY) {
    return ['quiet', `Aucun nouvel envoi depuis ${Math.trunc((now - requested) / DAY)} jours : désabonnement probable (non garanti).`];
  }
  return ['requested', 'Demande transmise. Google impose aux expéditeurs un traitement sous 48 h.'];
}
