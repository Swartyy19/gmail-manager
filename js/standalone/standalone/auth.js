// Connexion Google sans serveur : OAuth 2.0 « application web côté client » (redirection, response_type=token).
// - Le mot de passe Google n'est jamais vu par l'application : la saisie se fait sur accounts.google.com.
// - Le jeton d'accès dure environ 1 h ; il est gardé uniquement dans le stockage local de ce navigateur.
// - Aucun jeton de longue durée (refresh token) n'existe dans ce mode : le renouvellement passe par Google.
import { kvGet, kvSet, kvDelete } from './db.js';
import { CLIENT_ID } from './config.js';

export class AuthError extends Error {}

export const ROLES = {
  lecture: { scope: 'https://www.googleapis.com/auth/gmail.readonly', title: 'Lecture', detail: 'Consulter, analyser et indexer les e-mails.' },
  gestion: { scope: 'https://www.googleapis.com/auth/gmail.modify', title: 'Gestion',
    detail: 'Archiver, mettre à la corbeille, libellés, lu/non lu, spam. Jamais de suppression définitive.' },
  filtres: { scope: 'https://www.googleapis.com/auth/gmail.settings.basic', title: 'Filtres', detail: 'Créer des filtres Gmail.' },
  envoi: { scope: 'https://www.googleapis.com/auth/gmail.send', title: 'Envoi', detail: 'Envoyer les e-mails de désabonnement (méthode mailto).' },
};
export const DEMO_EMAIL = 'compte.demo@exemple.test';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const PENDING = 'gm-oauth-pending';
const CLIENT_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;
// Portée « mail.google.com » (suppression définitive) volontairement absente : jamais demandée.
const ALLOWED_SCOPES = new Set(Object.values(ROLES).map(r => r.scope));

/** Adresse de retour exacte à déclarer dans la console Google (page de l'application, sans fragment). */
export function redirectUri() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

export async function clientId() { return CLIENT_ID || (await kvGet('client_id')) || ''; }
export async function setClientId(value) {
  const id = String(value || '').trim();
  if (!CLIENT_RE.test(id)) throw new AuthError('Identifiant client invalide : il se termine par « .apps.googleusercontent.com ».');
  await kvSet('client_id', id);
  return id;
}
export const clientIsBuiltIn = () => Boolean(CLIENT_ID);

// -- Registre des comptes ----------------------------------------------------
export const listAccounts = async () => (await kvGet('accounts', [])).map(a => ({ ...a }));
export async function registerAccount(email, demo = false) {
  const accounts = await kvGet('accounts', []);
  if (!accounts.some(a => a.email === email)) { accounts.push({ email, demo }); await kvSet('accounts', accounts); }
}
export async function unregisterAccount(email) {
  await kvSet('accounts', (await kvGet('accounts', [])).filter(a => a.email !== email));
}

// -- Jetons ------------------------------------------------------------------
const tokenKey = email => `token:${email.toLowerCase()}`;
export const tokenRecord = email => kvGet(tokenKey(email));

export async function grantedRoles(email) {
  const record = await tokenRecord(email);
  const scopes = new Set(record?.scopes || []);
  return Object.keys(ROLES).filter(role => scopes.has(ROLES[role].scope));
}

/** Jeton valide couvrant le rôle, sinon AuthError explicite. */
export async function accessToken(email, role) {
  const record = await tokenRecord(email);
  if (!record?.scopes?.includes(ROLES[role].scope)) {
    throw new AuthError(`Autorisation « ${ROLES[role].title} » requise. Accordez-la depuis la page Comptes.`);
  }
  if (!record.access_token || record.expires_at - 60 < Date.now() / 1000) {
    throw new AuthError('Session Google expirée (elle dure environ 1 h). Touchez « Renouveler » en haut de l’écran.');
  }
  return record.access_token;
}

/** Révoque l'autorisation auprès de Google (réponse non lisible depuis le navigateur) et efface le jeton local. */
export async function revoke(email) {
  const record = await tokenRecord(email);
  if (record?.access_token) {
    try {
      await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', mode: 'no-cors', credentials: 'omit',
        body: new URLSearchParams({ token: record.access_token }) });
    } catch { /* Hors ligne : l'autorisation peut aussi être retirée sur myaccount.google.com */ }
  }
  await kvDelete(tokenKey(email));
}

// -- Redirection vers Google -------------------------------------------------
/**
 * mode : connect (nouveau compte, Lecture), authorize (ajout d'un rôle), renew (nouveau jeton, mêmes rôles).
 * La page quitte l'application puis y revient : handleRedirect() termine l'opération.
 */
export async function startAuth({ mode, email = '', role = 'lecture', silent = false }) {
  const id = await clientId();
  if (!id) throw new AuthError('Configurez d’abord l’identifiant client OAuth (page Comptes).');
  const current = email ? await grantedRoles(email) : [];
  const roles = new Set(mode === 'connect' ? ['lecture'] : [...current, ...(mode === 'authorize' ? [role] : [])]);
  if (!roles.size) roles.add('lecture');
  const state = crypto.getRandomValues(new Uint8Array(16)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '');
  localStorage.setItem(PENDING, JSON.stringify({ state, mode, email, role, silent, created: Date.now() }));
  const params = new URLSearchParams({
    client_id: id, redirect_uri: redirectUri(), response_type: 'token', include_granted_scopes: 'true', state,
    scope: [...roles].map(r => ROLES[r].scope).join(' '),
  });
  if (email) params.set('login_hint', email);
  if (silent) params.set('prompt', 'none');
  else if (mode === 'connect') params.set('prompt', 'select_account');
  location.assign(`${AUTH_URL}?${params}`);
  return new Promise(() => {}); // La page est en train de partir vers Google
}

/**
 * Au chargement : termine une connexion si l'adresse contient la réponse de Google.
 * Retourne { message, kind } à afficher, ou null.
 */
export async function handleRedirect() {
  const hash = location.hash.replace(/^#/, '');
  if (!/(^|&)(access_token|error)=/.test(hash)) return null;
  const answer = new URLSearchParams(hash);
  const pending = JSON.parse(localStorage.getItem(PENDING) || 'null');
  localStorage.removeItem(PENDING);
  history.replaceState(null, '', location.pathname + location.search + (pending?.mode === 'connect' ? '#/tableau-de-bord' : '#/comptes'));
  if (!pending || answer.get('state') !== pending.state || Date.now() - pending.created > 15 * 60 * 1000) {
    return { kind: 'bad', message: 'Réponse de Google ignorée : elle ne correspond à aucune demande en cours.' };
  }
  const error = answer.get('error');
  if (error) {
    if (pending.silent && ['interaction_required', 'login_required', 'consent_required', 'account_selection_required'].includes(error)) {
      await startAuth({ ...pending, silent: false }); // Google demande une confirmation : on la propose
    }
    return { kind: 'warn', message: error === 'access_denied' ? 'Autorisation refusée sur la page Google.' : `Connexion Google interrompue (${error}).` };
  }
  const token = answer.get('access_token');
  const scopes = (answer.get('scope') || '').split(' ').filter(s => ALLOWED_SCOPES.has(s));
  const expiresAt = Math.trunc(Date.now() / 1000) + Number(answer.get('expires_in') || 3600);
  if (!scopes.includes(ROLES.lecture.scope)) return { kind: 'bad', message: 'L’autorisation « Lecture » n’a pas été accordée.' };
  // Identité vérifiée auprès de Gmail avec le jeton lui-même.
  let email;
  try {
    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${token}` }, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error(String(response.status));
    email = String((await response.json()).emailAddress || '').toLowerCase();
  } catch {
    return { kind: 'bad', message: 'Impossible de vérifier le compte auprès de Gmail. Vérifiez la connexion et que l’API Gmail est activée.' };
  }
  if (!email) return { kind: 'bad', message: 'Compte Google non identifié.' };
  if (pending.email && pending.email.toLowerCase() !== email) {
    return { kind: 'bad', message: `Vous avez choisi ${email} au lieu de ${pending.email} : autorisation ignorée.` };
  }
  await kvSet(tokenKey(email), { access_token: token, expires_at: expiresAt, scopes });
  await registerAccount(email, false);
  if (pending.mode === 'connect') {
    const settings = await kvGet('settings', {});
    await kvSet('settings', { ...settings, active_account: email });
    return { kind: 'good', message: `Compte ${email} connecté.` };
  }
  if (pending.mode === 'authorize') return { kind: 'good', message: `Autorisation « ${ROLES[pending.role]?.title || pending.role} » accordée.` };
  return { kind: 'good', message: 'Session Google renouvelée.' };
}
