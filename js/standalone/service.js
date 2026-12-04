// Couche applicative dans le navigateur (portage de gmail_manager/service.py, sync.py et config.py) :
// comptes, vues, opérations groupées avec journal et annulation, règles, désabonnement, synchronisation.
import * as analysis from './analysis.js';
import * as unsub from './unsubscribe.js';
import * as auth from './auth.js';
import { kvGet, kvSet, kvDelete } from './db.js';
import { Index } from './store.js';
import { DemoGmail } from './demo.js';
import { GmailApi, GmailError, HistoryExpired, QuotaBudget, COST, QUOTA_PER_MINUTE } from './gmail.js';

const { DAY, hasLabel, unpackLabels } = analysis;
export class ServiceError extends Error {}

// -- Réglages ------------------------------------------------------------------------------
// Termes protégés génériques. Les termes personnels (employeur, établissement…) s'ajoutent dans Paramètres :
// ce fichier est publié et ne doit contenir aucune donnée personnelle.
export const DEFAULT_PROTECTION = {
  'Factures et garanties': ['facture', 'invoice', 'garantie', 'warranty', 'reçu', 'receipt', 'justificatif', 'avoir', 'remboursement', 'refund'],
  Commandes: ['confirmation de commande', 'votre commande', 'order confirmation', 'expédition', 'livraison', 'suivi de colis', 'shipment', 'tracking'],
  'Billets et réservations': ['billet', 'réservation', 'reservation', 'e-ticket', 'boarding pass', "carte d'embarquement", 'check-in', 'itinéraire'],
  'Banque et finances': ['banque', 'relevé', 'virement', 'prélèvement', 'échéancier', 'crédit', 'impôts', "avis d'imposition", 'bulletin de paie', 'fiche de paie'],
  Administratif: ['contrat', 'convention', 'assurance', 'attestation', 'convocation', 'démarche', 'mutuelle', 'caf', 'ameli', 'urssaf'],
  Professionnel: ['devis', 'candidature', 'entretien', 'recrutement', 'alternance'],
  Universitaire: ['université', 'examen', 'partiel', 'diplôme', 'inscription pédagogique'],
  'Sécurité et comptes': ['code de vérification', 'code de connexion', 'mot de passe', 'password', 'alerte de sécurité', 'security alert', '2FA',
    'nouvelle connexion', 'verification code'],
};
const DEFAULT_SETTINGS = {
  active_account: null,
  protection: DEFAULT_PROTECTION,
  thresholds: { promotions_days: 30, newsletter_days: 14, commercial_days: 180, large_mb: 5, notifications_keep: 5, notifications_min: 8, inactive_days: 90 },
  protect_attachments: true,
  protect_correspondents: true,
  load_remote_images: false,
  auto_sync_minutes: 10,
};

function merge(defaults, values) {
  const result = structuredClone(defaults);
  for (const [key, value] of Object.entries(values || {})) {
    const base = result[key];
    result[key] = base && typeof base === 'object' && !Array.isArray(base) && value && typeof value === 'object' && !Array.isArray(value) && key !== 'protection'
      ? merge(base, value) : value;
  }
  return result;
}

export class Settings {
  static async load() { const s = new Settings(); s.data = merge(DEFAULT_SETTINGS, await kvGet('settings', {})); return s; }
  get(key, fallback = null) { return structuredClone(this.data[key] ?? fallback); }
  all() { return structuredClone(this.data); }
  async update(values) { this.data = merge(this.data, values); await kvSet('settings', this.data); return this.all(); }
}

// -- Opérations sur les messages -------------------------------------------------------------
// clé : [titre, libellés ajoutés, libellés retirés, action inverse]
export const ACTIONS = {
  archive: ['Archivage', [], ['INBOX'], 'unarchive'],
  unarchive: ['Retour en boîte de réception', ['INBOX'], [], 'archive'],
  read: ['Marqué comme lu', [], ['UNREAD'], 'unread'],
  unread: ['Marqué comme non lu', ['UNREAD'], [], 'read'],
  star: ["Ajout d'une étoile", ['STARRED'], [], 'unstar'],
  unstar: ["Retrait de l'étoile", [], ['STARRED'], 'star'],
  spam: ['Signalé comme spam', ['SPAM'], ['INBOX'], 'unspam'],
  unspam: ['Retiré du spam', ['INBOX'], ['SPAM'], 'spam'],
  trash: ['Mise à la corbeille', null, null, 'untrash'],
  untrash: ['Restauré depuis la corbeille', null, null, 'trash'],
  label_add: ['Libellé ajouté', null, null, 'label_remove'],
  label_remove: ['Libellé retiré', null, null, 'label_add'],
};

const budget = new QuotaBudget();

export class Account {
  static async open(email, demo, settings) {
    const account = new Account();
    Object.assign(account, { email, demo, settings, revision: 0, cache: null, syncing: false });
    account.index = await Index.open(email);
    account.demoApi = demo ? await DemoGmail.open(email) : null;
    return account;
  }

  api(role) { return this.demo ? this.demoApi : new GmailApi(r => auth.accessToken(this.email, r), role, budget); }
  async roles() { return this.demo ? Object.keys(auth.ROLES) : auth.grantedRoles(this.email); }
  async require(role) {
    if (!(await this.roles()).includes(role)) throw new ServiceError(`Autorisation « ${auth.ROLES[role].title} » requise. Accordez-la depuis la page Comptes.`);
  }
  invalidate() { this.revision++; }

  /** Analyse mise en cache (recalculée si l'index, les règles ou les réglages changent). */
  analysis() {
    const key = `${this.index.version}|${this.revision}|${JSON.stringify(this.settings.data)}`;
    if (this.cache?.key === key) return this.cache;
    const rows = this.index.allRows();
    const settings = this.settings.all();
    const lists = this.index.senderLists();
    const protectRules = this.index.rules().filter(r => r.enabled && r.action?.type === 'protect').map(r => [r.name, rulePredicate(r.conditions)]);
    const ctx = new analysis.Context(settings, {
      keep: Object.keys(lists).filter(e => lists[e] === 'keep'), block: Object.keys(lists).filter(e => lists[e] === 'block'),
      correspondents: analysis.correspondents(rows), protectRules });
    const [groups, protectedIds] = analysis.cleanupGroups(rows, ctx);
    this.cache = { key, rows, byId: new Map(rows.map(r => [r.id, r])), ctx, groups, protected: protectedIds, lists };
    return this.cache;
  }
}

export class App {
  static async load() { const app = new App(); app.settings = await Settings.load(); app.accounts = new Map(); return app; }
  listAccounts() { return auth.listAccounts(); }

  async account(email = null) {
    email = email || this.settings.get('active_account');
    const known = new Map((await this.listAccounts()).map(a => [a.email, a]));
    if (!email || !known.has(email)) throw new ServiceError('Aucun compte sélectionné. Connectez un compte Gmail ou ouvrez la démonstration.');
    if (!this.accounts.has(email)) this.accounts.set(email, Account.open(email, Boolean(known.get(email).demo), this.settings));
    return this.accounts.get(email);
  }

  async select(email) {
    if (!(await this.listAccounts()).some(a => a.email === email)) throw new ServiceError('Compte inconnu.');
    await this.settings.update({ active_account: email });
  }

  async openDemo() { await auth.registerAccount(auth.DEMO_EMAIL, true); await this.select(auth.DEMO_EMAIL); }

  async forget(email, { purge = true, revoke = true } = {}) {
    const opened = this.accounts.get(email);
    this.accounts.delete(email);
    if (opened) (await opened).index.close();
    if (revoke) await auth.revoke(email);
    await auth.unregisterAccount(email);
    if (purge) { await Index.destroy(email); await kvDelete(`demo:${email}`); }
    if (this.settings.get('active_account') === email) {
      const remaining = await this.listAccounts();
      await this.settings.update({ active_account: remaining[0]?.email || null });
    }
  }
}

// -- Règles personnalisées -------------------------------------------------------------
export function rulePredicate(conditions = {}) {
  const now = Date.now() / 1000;
  const sender = analysis.normal(conditions.sender || '').trim();
  const domain = (conditions.domain || '').trim().toLowerCase().replace(/^@+/, '');
  const subject = analysis.normal(conditions.subject || '').trim();
  const category = conditions.category || '';
  const label = conditions.label || '';
  const older = Number(conditions.older_than || 0);
  const larger = Number(conditions.larger_than_mb || 0);
  const { newsletter, unread } = conditions;
  if (!(sender || domain || subject || category || label || older || larger || newsletter === true || (unread !== undefined && unread !== null))) {
    throw new ServiceError('Une règle doit comporter au moins une condition.');
  }
  return row => {
    const labels = unpackLabels(row.labels);
    if (sender && !analysis.normal(`${row.sender_email} ${row.sender_name}`).includes(sender)) return false;
    if (domain && !(row.sender_domain === domain || row.sender_domain.endsWith('.' + domain))) return false;
    if (subject && !analysis.normal(row.subject).includes(subject)) return false;
    if (category && !labels.has(category)) return false;
    if (label && !labels.has(label)) return false;
    if (older && !(row.internal_date && row.internal_date / 1000 < now - older * DAY)) return false;
    if (larger && row.size < larger * 1048576) return false;
    if (newsletter === true && !(row.list_unsub || row.list_id)) return false;
    if (unread === true && !labels.has('UNREAD')) return false;
    if (unread === false && labels.has('UNREAD')) return false;
    return true;
  };
}

function alreadyApplied(action, labels) {
  const kind = action.type;
  return (kind === 'archive' && !labels.has('INBOX')) || (kind === 'read' && !labels.has('UNREAD')) || (kind === 'label_add' && labels.has(action.label_id));
}

export function simulateRule(account, rule) {
  const data = account.analysis();
  const predicate = rulePredicate(rule.conditions);
  const action = rule.action || {};
  const skipProtected = (rule.conditions.skip_protected ?? true) && action.type !== 'protect';
  const matched = [];
  let excluded = 0;
  for (const row of data.rows) {
    if (hasLabel(row, 'SENT') || !predicate(row)) continue;
    if (skipProtected && data.protected.has(row.id)) { excluded++; continue; }
    if (alreadyApplied(action, unpackLabels(row.labels))) continue;
    matched.push(row);
  }
  matched.sort((a, b) => b.internal_date - a.internal_date);
  return [matched, excluded];
}

// -- Vues --------------------------------------------------------------------------------
const sum = (values, f) => values.reduce((s, v) => s + f(v), 0);
const spamSenders = account => new Set(account.index.allRows(false).filter(r => hasLabel(r, 'SPAM')).map(r => r.sender_email));

function unions(groups) {
  const safe = new Set(), review = new Set();
  for (const [key, ids] of Object.entries(groups)) for (const id of ids.keys()) (analysis.GROUPS[key][3] === 'safe' ? safe : review).add(id);
  for (const id of safe) review.delete(id);
  return [safe, review];
}

export function dashboard(account) {
  const data = account.analysis();
  const rows = data.rows;
  const labels = new Map(account.index.labels().map(l => [l.id, l]));
  const settings = account.settings.all();
  const now = Date.now() / 1000;
  const largeLimit = settings.thresholds.large_mb * 1048576;
  const received = rows.filter(r => !hasLabel(r, 'SENT'));
  const old = received.filter(r => r.internal_date && r.internal_date / 1000 < now - 2 * 365 * DAY);
  const large = received.filter(r => r.size >= largeLimit);
  const newsletters = received.filter(r => r.list_unsub || r.list_id);
  const senders = new Map(), names = new Map(), sizes = new Map(), unreadBy = new Map();
  for (const r of received) {
    if (r.sender_email) analysis.inc(senders, r.sender_email);
    names.set(r.sender_email, r.sender_name);
    analysis.inc(sizes, r.sender_email, r.size);
    analysis.inc(unreadBy, r.sender_email, hasLabel(r, 'UNREAD') ? 1 : 0);
  }
  const [safe, review] = unions(data.groups);
  const lab = key => ({ total: labels.get(key)?.total ?? null, unread: labels.get(key)?.unread ?? null });
  return {
    profile: account.index.getMeta('profile', {}),
    last_sync: account.index.getMeta('last_sync'),
    indexed: rows.length,
    pending: account.index.pendingCount(),
    inbox: lab('INBOX'), spam: lab('SPAM'), trash: lab('TRASH'), sent: lab('SENT'), unread: lab('UNREAD'), starred: lab('STARRED'),
    categories: Object.entries(analysis.CATEGORIES).map(([key, name]) => ({ key, name, total: labels.get(key)?.total ?? null,
      unread: labels.get(key)?.unread ?? null, indexed: received.filter(r => hasLabel(r, key)).length })),
    size_indexed: sum(rows, r => r.size),
    monthly: analysis.monthlyVolume(rows),
    top_senders: analysis.mostCommon(senders, 10).map(([email, count]) => ({ email, name: names.get(email) || email, count,
      unread: unreadBy.get(email) || 0, size: sizes.get(email) || 0 })),
    newsletters: { senders: new Set(newsletters.map(r => r.sender_email)).size, messages: newsletters.length,
      unread: newsletters.filter(r => hasLabel(r, 'UNREAD')).length },
    promotions: received.filter(r => hasLabel(r, 'CATEGORY_PROMOTIONS')).length,
    old: { count: old.length, size: sum(old, r => r.size) },
    large: { count: large.length, size: sum(large, r => r.size), threshold_mb: settings.thresholds.large_mb },
    cleanup: { count: safe.size, size: sum([...safe], id => data.byId.get(id)?.size || 0), review: review.size,
      groups: analysis.summarizeGroups(data.groups, data.byId) },
    protected: data.protected.size,
    history: account.index.journal(8),
  };
}

const SORTS = { date: r => r.internal_date, sender: r => (r.sender_name || '').toLowerCase(), subject: r => (r.subject || '').toLowerCase(),
  size: r => r.size, category: r => r.labels };

function filterPredicate(filters) {
  const tests = [analysis.visible];
  const words = (filters.q || '').trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (words.length) tests.push(r => words.every(w => [r.subject, r.snippet, r.sender_name, r.sender_email].some(f => (f || '').toLowerCase().includes(w))));
  if (filters.category) tests.push(r => hasLabel(r, filters.category));
  if (filters.status === 'unread') tests.push(r => hasLabel(r, 'UNREAD'));
  else if (filters.status === 'read') tests.push(r => !hasLabel(r, 'UNREAD'));
  else if (filters.status === 'starred') tests.push(r => hasLabel(r, 'STARRED'));
  const box = filters.box;
  if (box === 'inbox') tests.push(r => hasLabel(r, 'INBOX'));
  else if (box === 'archived') tests.push(r => !hasLabel(r, 'INBOX') && !hasLabel(r, 'SENT'));
  else if (box === 'sent') tests.push(r => hasLabel(r, 'SENT'));
  else if (box !== 'all') tests.push(r => !hasLabel(r, 'SENT'));
  if (filters.label) tests.push(r => hasLabel(r, filters.label));
  if (filters.sender) {
    const senders = new Set((Array.isArray(filters.sender) ? filters.sender : String(filters.sender).split(',')).map(s => s.trim()).filter(Boolean));
    tests.push(r => senders.has(r.sender_email));
  }
  if (filters.domain) tests.push(r => r.sender_domain.toLowerCase().endsWith(String(filters.domain).toLowerCase()));
  if (filters.older_days) { const limit = (Date.now() / 1000 - Number(filters.older_days) * DAY) * 1000; tests.push(r => r.internal_date < limit); }
  if (filters.min_size_mb) { const min = Number(filters.min_size_mb) * 1048576; tests.push(r => r.size >= min); }
  if (filters.newsletter) tests.push(r => r.list_unsub || r.list_id);
  if (filters.attachment) tests.push(r => r.has_attachment === 1);
  if (filters._ids) { const ids = new Set(filters._ids); tests.push(r => ids.has(r.id)); }
  return row => tests.every(t => t(row));
}

async function resolveGmailQuery(account, filters) {
  const query = (filters.gmail_q || '').trim();
  if (!query) return filters;
  const api = account.api('lecture');
  const ids = await api.allIds({ query, limit: 2000 });
  const known = account.index.knownIds();
  const missing = ids.filter(id => !known.has(id)).slice(0, 500);
  if (missing.length) {
    const metadata = await api.getMetadata(missing);
    await account.index.upsertMessages(Object.values(metadata).filter(Boolean).map(analysis.parseMessage));
  }
  return { ...filters, _ids: ids };
}

function groupFilter(account, filters) {
  if (!filters.group) return filters;
  return { ...filters, _ids: [...(account.analysis().groups[filters.group]?.keys() || [])] };
}

export function present(row, data = null, reasons = null) {
  const labels = unpackLabels(row.labels);
  const item = {
    id: row.id, thread_id: row.thread_id, date: row.internal_date, sender: row.sender_name || row.sender_email, email: row.sender_email,
    subject: row.subject || '(sans objet)', snippet: row.snippet, size: row.size, unread: labels.has('UNREAD'), starred: labels.has('STARRED'),
    inbox: labels.has('INBOX'), category: analysis.category(labels), attachment: Boolean(row.has_attachment),
    newsletter: Boolean(row.list_unsub || row.list_id), labels: [...labels].filter(l => l.startsWith('Label_')).sort(),
  };
  if (data) item.protected = data.protected.get(row.id) ?? null;
  if (reasons) item.reason = reasons.get(row.id) || '';
  return item;
}

export async function listMessages(account, filters, page = 1, size = 50) {
  filters = groupFilter(account, await resolveGmailQuery(account, filters));
  const predicate = filterPredicate(filters);
  const key = SORTS[filters.sort] || SORTS.date;
  const dir = filters.dir === 'asc' ? 1 : -1;
  const rows = account.index.allRows(false).filter(predicate).sort((a, b) => {
    const x = key(a), y = key(b);
    return (x < y ? -1 : x > y ? 1 : 0) * dir || (a.id < b.id ? -1 : 1);
  });
  size = Math.max(10, Math.min(200, Number(size) || 50));
  page = Math.max(1, Number(page) || 1);
  const data = account.analysis();
  const reasons = filters.group ? data.groups[filters.group] : null;
  return { total: rows.length, total_size: sum(rows, r => r.size), page, size,
    rows: rows.slice((page - 1) * size, page * size).map(r => present(r, data, reasons)) };
}

export async function matchingIds(account, filters) {
  filters = groupFilter(account, await resolveGmailQuery(account, filters));
  const predicate = filterPredicate(filters);
  return account.index.allRows(false).filter(predicate).map(r => r.id);
}

function decode(data) {
  const binary = atob(data.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (data.length % 4)) % 4));
  return new TextDecoder('utf-8', { fatal: false }).decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
}

export async function messageView(account, id) {
  const item = await account.api('lecture').getFull(id);
  const headers = {};
  for (const hd of item.payload?.headers || []) if (!(hd.name.toLowerCase() in headers)) headers[hd.name.toLowerCase()] = hd.value;
  const text = [], html = [], attachments = [];
  const walk = (part, depth = 0) => {
    if (depth > 15) return;
    const mime = part.mimeType || '';
    const body = part.body || {};
    if (part.filename) attachments.push({ name: part.filename, size: body.size || 0, type: mime });
    else if (mime === 'text/plain' && body.data) text.push(decode(body.data));
    else if (mime === 'text/html' && body.data) html.push(decode(body.data));
    for (const child of part.parts || []) walk(child, depth + 1);
  };
  walk(item.payload || {});
  const row = account.index.messages.get(id);
  const data = account.analysis();
  return { id, thread_id: item.threadId, from: headers.from || '', to: headers.to || '', cc: headers.cc || '',
    date: Number(item.internalDate || 0), subject: headers.subject || '(sans objet)', html: html.join('\n'), text: text.join('\n\n'),
    attachments, labels: item.labelIds || [], size: item.sizeEstimate || 0, protected: data.protected.get(id) ?? null,
    meta: row ? present(row, data) : null };
}

/** Adresse de la conversation dans Gmail : ouverte par l'utilisateur lui-même, jamais automatiquement. */
export function openInGmail(account, threadId) {
  if (!/^[0-9a-f]{6,32}$/.test(threadId || '')) throw new ServiceError('Identifiant de conversation invalide.');
  if (account.demo) throw new ServiceError('Indisponible en mode démonstration (message fictif).');
  return `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(account.email)}#all/${threadId}`;
}

export function sendersView(account) {
  const data = account.analysis();
  const result = analysis.senders(data.rows, data.lists, account.index.unsubscribes(), spamSenders(account));
  for (const entry of result) {
    const row = entry.unsub_row;
    delete entry.unsub_row;
    entry.unsub_method = row ? unsub.analyze(row, entry.spam, account.demo).method : 'none';
  }
  return result.sort((a, b) => b.count - a.count);
}

export function subscriptionsView(account) {
  const data = account.analysis();
  const records = account.index.unsubscribes();
  const entries = analysis.senders(data.rows, data.lists, records, spamSenders(account));
  const dates = new Map();
  for (const row of data.rows) { const list = dates.get(row.sender_email); if (list) list.push(row.internal_date); else dates.set(row.sender_email, [row.internal_date]); }
  const result = [];
  for (const entry of entries) {
    const row = entry.unsub_row;
    delete entry.unsub_row;
    if (!row && !entry.newsletter) continue;
    const info = row ? unsub.analyze(row, entry.spam, account.demo)
      : { method: entry.spam ? 'spam' : 'none', auto: false, host: '', manual_url: '', mailto: '', warning: '' };
    const record = records[entry.email];
    let status = null;
    if (record) {
      const [state, detail] = unsub.followUp(record, dates.get(entry.email) || []);
      status = { state, detail, method: record.method, requested_at: record.requested_at };
    }
    delete info.manual_url;
    result.push({ ...entry, unsub: info, method_label: unsub.METHOD_LABELS[info.method], status });
  }
  return result.sort((a, b) => (a.status !== null) - (b.status !== null) || b.count - a.count);
}

export function cleanupView(account) {
  const data = account.analysis();
  const [safe, review] = unions(data.groups);
  const reasons = new Map();
  for (const r of data.protected.values()) analysis.inc(reasons, r.split(' : ')[0]);
  return { groups: analysis.summarizeGroups(data.groups, data.byId),
    safe: { count: safe.size, size: sum([...safe], id => data.byId.get(id)?.size || 0) }, review: { count: review.size },
    protected: data.protected.size, protected_reasons: analysis.mostCommon(reasons), indexed: data.rows.length };
}

// -- Exécution des opérations ----------------------------------------------------------------
export async function labelId(account, params) {
  if (params.label_id) return params.label_id;
  const name = (params.label_name || '').trim();
  if (!name) throw new ServiceError('Libellé non précisé.');
  const existing = new Map(account.index.labels().map(l => [l.name.toLowerCase(), l.id]));
  if (existing.has(name.toLowerCase())) return existing.get(name.toLowerCase());
  const created = await account.api('gestion').createLabel(name);
  await refreshLabels(account.api('lecture'), account.index);
  return created.id;
}

/** Applique une opération groupée, met à jour l'index et journalise (avec annulation). */
export async function execute(account, kind, ids, params = {}, job = null, origin = 'Sélection manuelle') {
  if (!(kind in ACTIONS)) throw new ServiceError('Opération inconnue.');
  await account.require('gestion');
  ids = [...new Set(ids)];
  if (!ids.length) throw new ServiceError('Aucun message sélectionné.');
  params = { ...params };
  let [title, add, remove, inverse] = ACTIONS[kind];
  const api = account.api('gestion');
  if (kind === 'label_add' || kind === 'label_remove') {
    params.label_id = await labelId(account, params);
    add = kind === 'label_add' ? [params.label_id] : [];
    remove = kind === 'label_remove' ? [params.label_id] : [];
  }
  const done = [], errors = {};
  for (let start = 0; start < ids.length; start += 500) {
    const group = ids.slice(start, start + 500);
    if (job) { job.check(); job.update(start / ids.length, `${title} : ${start.toLocaleString('fr-FR')} / ${ids.length.toLocaleString('fr-FR')}`); }
    if (kind === 'trash' || kind === 'untrash') {
      const [ok, failed] = await api.trash(group, kind === 'untrash');
      done.push(...ok);
      Object.assign(errors, failed);
      if (ok.length) await account.index.modifyLabels(ok, kind === 'untrash' ? [] : ['TRASH'], kind === 'untrash' ? ['TRASH'] : []);
    } else {
      await api.batchModify(group, add, remove);
      done.push(...group);
      await account.index.modifyLabels(group, add, remove);
    }
  }
  const failures = Object.keys(errors).length;
  const status = !failures ? 'Réussi' : done.length ? 'Partiel' : 'Échec';
  const labelName = params.label_id ? account.index.labels().find(l => l.id === params.label_id)?.name || '' : '';
  const entry = await account.index.log(kind, title + (labelName ? ` « ${labelName} »` : ''), done.length, status,
    { origin, errors: failures, requested: ids.length }, done.length ? { kind: inverse, ids: done, params } : null);
  job?.update(1, `${title} terminé : ${done.length} message(s)`);
  return { done: done.length, errors: failures, status, journal: entry, error_detail: Object.values(errors)[0] || '' };
}

export async function undo(account, entryId, job = null) {
  const entry = account.index.journalEntry(entryId);
  if (!entry || !entry.undo || entry.undone) throw new ServiceError('Cette opération ne peut pas être annulée.');
  const spec = entry.undo;
  const result = await execute(account, spec.kind, spec.ids, spec.params || {}, job, `Annulation de l'opération n°${entryId}`);
  await account.index.markUndone(entryId);
  return result;
}

export function cleanupIds(account, group, exclude = []) {
  const data = account.analysis();
  if (!(group in data.groups)) throw new ServiceError('Catégorie de nettoyage inconnue.');
  const skip = new Set(exclude);
  // Les protections sont réévaluées à l'instant de l'exécution.
  const allowed = group === 'large' ? [undefined, analysis.ATTACHMENT_REASON] : [undefined];
  return [...data.groups[group].keys()].filter(id => !skip.has(id) && allowed.includes(data.protected.get(id)));
}

export async function unsubscribeSenders(account, emails, cleanup = 'none', job = null) {
  const data = account.analysis();
  const spam = spamSenders(account);
  const roles = await account.roles();
  const results = [];
  for (const [position, email] of emails.entries()) {
    if (job) { job.check(); job.update(position / Math.max(1, emails.length), `Désabonnement : ${email}`); }
    const rows = data.rows.filter(r => r.sender_email === email && r.list_unsub).sort((a, b) => b.internal_date - a.internal_date);
    if (!rows.length) { results.push({ email, state: 'none', detail: 'Aucun mécanisme de désabonnement trouvé.' }); continue; }
    const row = rows[0];
    const isSpam = spam.has(email) || row.auth === 'fail';
    const info = unsub.analyze(row, isSpam, account.demo);
    const [https, , mailto] = unsub.parseHeader(row.list_unsub);
    let state, detail;
    if (info.method === 'one-click') {
      [state, detail] = account.demo ? ['requested', 'Simulation : aucune requête réseau envoyée (mode démonstration).'] : await unsub.sendOneClick(https[0]);
    } else if (info.method === 'mailto') {
      if (!roles.includes('envoi')) [state, detail] = ['manual', 'Autorisation « Envoi » requise pour envoyer l’e-mail de désabonnement.'];
      else {
        const [address, raw] = unsub.buildMailto(mailto[0], account.email);
        try {
          await account.api('envoi').sendRaw(raw);
          [state, detail] = ['requested', `E-mail de désabonnement envoyé à ${address}` + (account.demo ? ' (simulation).' : '.')];
        } catch (error) {
          if (!(error instanceof GmailError || error instanceof auth.AuthError)) throw error;
          [state, detail] = ['error', error.message];
        }
      }
    } else if (info.method === 'spam') [state, detail] = ['skipped', 'Spam probable : aucun désabonnement tenté. Utilisez « Signaler comme spam ».'];
    else [state, detail] = ['manual', 'Désabonnement automatique impossible : utilisez le lien manuel.'];
    if (['requested', 'failed', 'error'].includes(state)) await account.index.saveUnsubscribe(email, info.method, state, detail);
    let cleaned = 0;
    if (state === 'requested' && ['archive', 'trash'].includes(cleanup)) {
      const ids = data.rows.filter(r => r.sender_email === email && !data.protected.has(r.id) && (cleanup === 'trash' || hasLabel(r, 'INBOX'))).map(r => r.id);
      if (ids.length) cleaned = (await execute(account, cleanup, ids, {}, null, `Après désabonnement de ${email}`)).done;
    }
    results.push({ email, state, detail, method: info.method, cleaned });
  }
  const requested = results.filter(r => r.state === 'requested').length;
  await account.index.log('unsubscribe', 'Désabonnement', requested, requested === results.length ? 'Réussi' : requested ? 'Partiel' : 'Échec',
    { results: results.map(r => ({ email: r.email, state: r.state, detail: r.detail })) });
  account.invalidate();
  return results;
}

/** Lien de désabonnement manuel : renvoyé à l'interface, qui le fait ouvrir par un geste de l'utilisateur. */
export async function manualUnsubscribeUrl(account, email) {
  const rows = account.analysis().rows.filter(r => r.sender_email === email && r.list_unsub).sort((a, b) => b.internal_date - a.internal_date);
  if (!rows.length) throw new ServiceError('Aucun lien de désabonnement pour cet expéditeur.');
  const info = unsub.analyze(rows[0], false, account.demo);
  let url = info.manual_url || '';
  if (!url) { const [https, http] = unsub.parseHeader(rows[0].list_unsub); url = (https[0] || http[0] || ''); }
  if (!url) throw new ServiceError('Aucun lien web disponible.');
  if (account.demo) return { opened: false, url_host: info.host || '', detail: 'Mode démonstration : le lien fictif n’est pas ouvert.' };
  await account.index.saveUnsubscribe(email, info.method, 'manual_opened', 'Lien proposé sur cet appareil : terminez la procédure sur le site.');
  account.invalidate();
  return { opened: false, url, url_host: info.host || '' };
}

export async function createFilter(account, spec) {
  await account.require('filtres');
  const criteria = Object.fromEntries(Object.entries(spec.criteria || {}).filter(([k, v]) => v && ['from', 'to', 'subject', 'query', 'hasAttachment', 'excludeChats'].includes(k)));
  if (!Object.keys(criteria).length) throw new ServiceError('Critère de filtre manquant.');
  const choice = spec.action || {};
  const adds = [], removes = [];
  if (choice.archive) removes.push('INBOX');
  if (choice.read) removes.push('UNREAD');
  if (choice.trash) adds.push('TRASH');
  if (choice.label_id || choice.label_name) { await account.require('gestion'); adds.push(await labelId(account, choice)); }
  if (choice.never_spam) removes.push('SPAM');
  if (!adds.length && !removes.length) throw new ServiceError('Choisissez au moins une action pour le filtre.');
  const action = {};
  if (adds.length) action.addLabelIds = adds;
  if (removes.length) action.removeLabelIds = removes;
  const created = await account.api('filtres').createFilter(criteria, action);
  await account.index.log('filter', 'Filtre Gmail créé', 0, 'Réussi', { criteria, action });
  return created;
}

export async function listFilters(account) {
  const role = (await account.roles()).includes('filtres') ? 'filtres' : 'lecture';
  try { return await account.api(role).filters(); } catch (error) { throw new ServiceError(error.message); }
}

export async function runRule(account, rule, job = null) {
  const action = rule.action || {};
  if (action.type === 'protect') throw new ServiceError('Une règle de conservation agit en permanence et ne s’exécute pas.');
  const [matched] = simulateRule(account, rule);
  if (rule.id) await account.index.touchRule(rule.id);
  if (!matched.length) return { done: 0, errors: 0, status: 'Aucun message concerné' };
  const kind = { archive: 'archive', trash: 'trash', read: 'read', label_add: 'label_add', spam: 'spam' }[action.type];
  if (!kind) throw new ServiceError('Action de règle inconnue.');
  const params = Object.fromEntries(Object.entries(action).filter(([k]) => k.startsWith('label_')));
  return execute(account, kind, matched.map(r => r.id), params, job, `Règle « ${rule.name} »`);
}

export async function runEnabledRules(account, job = null) {
  const results = [];
  for (const rule of account.index.rules()) {
    if (!rule.enabled || rule.action?.type === 'protect') continue;
    try { results.push({ rule: rule.name, ...(await runRule(account, rule, job)) }); } catch (error) {
      if (!(error instanceof ServiceError || error instanceof GmailError || error instanceof auth.AuthError)) throw error;
      results.push({ rule: rule.name, status: 'Échec', error: error.message });
    }
  }
  return results;
}

export function report(account, days = 30) {
  const since = Math.trunc(Date.now() / 1000 - days * DAY);
  const entries = account.index.journal(5000, since);
  const byAction = new Map();
  for (const entry of entries) if (!entry.undone) analysis.inc(byAction, entry.title.split(' «')[0], entry.count);
  const dash = dashboard(account);
  const stamp = new Date();
  const pad = n => String(n).padStart(2, '0');
  const generated = `${pad(stamp.getDate())}/${pad(stamp.getMonth() + 1)}/${stamp.getFullYear()} à ${pad(stamp.getHours())}:${pad(stamp.getMinutes())}`;
  const mbs = v => (v / 1048576).toFixed(1);
  const lines = [`# Bilan Gmail Manager 2.0 — ${account.email}`, '', `Période : ${days} derniers jours (généré le ${generated}).`, '', '## Opérations effectuées', ''];
  const ops = analysis.mostCommon(byAction);
  if (ops.length) lines.push(...ops.map(([name, count]) => `- ${name} : ${count} message(s)`)); else lines.push('- Aucune opération sur la période.');
  lines.push('', '## État actuel', '', `- Messages indexés : ${dash.indexed}`,
    `- Non lus (boîte de réception) : ${dash.inbox.unread ?? 'n.c.'}`,
    `- Newsletters : ${dash.newsletters.senders} expéditeurs, ${dash.newsletters.messages} messages`,
    `- Potentiel de nettoyage : ${dash.cleanup.count} messages (${mbs(dash.cleanup.size)} Mo)`,
    `- Messages protégés par les règles : ${dash.protected}`, '', '## Détail du potentiel de nettoyage', '',
    ...dash.cleanup.groups.map(g => `- ${g.title} : ${g.count} message(s), ${mbs(g.size)} Mo`));
  return { days, operations: ops.map(([name, count]) => ({ name, count })), entries: entries.length, markdown: lines.join('\n') };
}

// -- Synchronisation (portage de sync.py) ------------------------------------------------------
const BATCH = 100;
const RECONCILE_LABELS = ['INBOX', 'UNREAD', 'STARRED', 'IMPORTANT'];
const COUNTED = new Set(['INBOX', 'SENT', 'SPAM', 'TRASH', 'UNREAD', 'STARRED', 'IMPORTANT', 'CATEGORY_PERSONAL', 'CATEGORY_SOCIAL',
  'CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS']);

export async function refreshLabels(api, index) {
  const detailed = [];
  for (const label of await api.labels()) {
    let item = label;
    if (COUNTED.has(label.id) || label.type === 'user') {
      try { item = await api.labelDetails(label.id); } catch (error) { if (!(error instanceof GmailError)) throw error; }
    }
    detailed.push(item);
  }
  await index.saveLabels(detailed);
}

async function applyHistory(index, records) {
  const known = index.knownIds();
  const updates = new Map(), deleted = new Set();
  let added = [];
  for (const record of records) {
    for (const item of record.messagesDeleted || []) deleted.add(item.message.id);
    for (const item of record.messagesAdded || []) {
      const m = item.message;
      if (!known.has(m.id)) added.push(m.id); else updates.set(m.id, new Set(m.labelIds || []));
    }
    for (const key of ['labelsAdded', 'labelsRemoved']) {
      for (const item of record[key] || []) {
        const m = item.message;
        if (known.has(m.id) && m.labelIds) updates.set(m.id, new Set(m.labelIds));
        else if (!known.has(m.id)) added.push(m.id);
      }
    }
  }
  for (const id of deleted) updates.delete(id);
  if (deleted.size) await index.deleteMessages([...deleted]);
  if (updates.size) await index.setLabels(updates);
  added = [...new Set(added)].filter(id => !deleted.has(id));
  const base = -Math.trunc(Date.now() / 1000);
  if (added.length) await index.addPending(added.map((id, i) => [id, base + i]));
  return [added.length, updates.size, deleted.size];
}

async function fullInventory(api, index, job) {
  job.update(null, 'Inventaire des messages Gmail…');
  const listed = [];
  for await (const page of api.listIds()) {
    listed.push(...page);
    job.update(null, `Inventaire : ${listed.length.toLocaleString('fr-FR')} messages trouvés`);
    job.check();
  }
  const known = index.knownIds();
  const listedSet = new Set(listed);
  // Messages visibles disparus de Gmail (supprimés, ou déplacés en corbeille/spam).
  const vanished = [...known].filter(id => !listedSet.has(id));
  if (vanished.length) {
    const gone = [...index.labelsOf(vanished)].filter(([, l]) => !l.has('TRASH') && !l.has('SPAM')).map(([id]) => id);
    await index.deleteMessages(gone);
  }
  await index.addPending(listed.map((id, rank) => [id, rank]).filter(([id]) => !known.has(id)));
  // Échantillon récent du dossier Spam : sert à repérer les expéditeurs indésirables.
  const spam = await api.allIds({ labelIds: ['SPAM'], includeSpamTrash: true, limit: 100 });
  await index.addPending(spam.map((id, rank) => [id, listed.length + rank]).filter(([id]) => !known.has(id)));
  if (known.size) {
    job.update(null, 'Mise à jour des statuts (lu, boîte de réception, suivis)…');
    const current = index.labelsOf([...known].filter(id => listedSet.has(id)));
    const members = {};
    for (const label of RECONCILE_LABELS) { members[label] = new Set(await api.allIds({ labelIds: [label] })); job.check(); }
    const updates = new Map();
    for (const [id, labels] of current) {
      const next = new Set(labels);
      for (const [label, ids] of Object.entries(members)) { if (ids.has(id)) next.add(label); else next.delete(label); }
      if (next.size !== labels.size || [...next].some(l => !labels.has(l))) updates.set(id, next);
    }
    if (updates.size) await index.setLabels(updates);
  }
  await index.setMeta('full_listed', true);
  return listed.length;
}

/** Synchronise le compte. `job` fournit update(progression, message) et check(). */
export async function sync(account, job, full = false) {
  const api = account.api('lecture');
  const index = account.index;
  const started = Date.now() / 1000;
  job.update(null, 'Connexion à Gmail…');
  const profile = await api.profile();
  const startHistory = profile.historyId;
  await index.setMeta('profile', { messagesTotal: profile.messagesTotal, threadsTotal: profile.threadsTotal, checked: Math.trunc(started) });
  job.update(null, 'Lecture des libellés et compteurs…');
  await refreshLabels(api, index);
  let mode = 'incremental';
  const stats = {};
  const historyId = index.getMeta('history_id');
  if (full || !historyId || !index.getMeta('full_listed')) mode = 'full';
  else {
    try {
      job.update(null, 'Récupération des changements récents…');
      const [records] = await api.history(historyId);
      [stats.added, stats.changed, stats.deleted] = await applyHistory(index, records);
    } catch (error) {
      if (!(error instanceof HistoryExpired)) throw error;
      mode = 'full';
    }
  }
  if (mode === 'full') stats.listed = await fullInventory(api, index, job);

  const total = index.pendingCount();
  let done = 0;
  for (;;) {
    job.check();
    const batch = index.pendingBatch(BATCH);
    if (!batch.length) break;
    const metadata = await api.getMetadata(batch);
    await index.upsertMessages(Object.values(metadata).filter(Boolean).map(analysis.parseMessage));
    const missing = batch.filter(id => !metadata[id]);
    if (missing.length) await index.dropPending(missing);
    done += batch.length;
    const elapsed = Math.max(1, Date.now() / 1000 - started);
    // Le débit est plafonné par le quota Google : l'estimation ne descend jamais sous ce plancher.
    const floor = (total - done) * COST.get / QUOTA_PER_MINUTE * 60;
    const remaining = Math.max(floor, (total - done) / (done / elapsed || 1));
    job.update(total ? done / total : null, `Indexation : ${done.toLocaleString('fr-FR')} / ${total.toLocaleString('fr-FR')} messages`
      + (remaining > 20 ? ` — environ ${Math.trunc(remaining / 60)} min ${Math.trunc(remaining % 60)} s restantes` : ''));
  }
  stats.fetched = done;
  job.update(null, 'Repérage des pièces jointes…');
  await index.setAttachments(new Set(await api.allIds({ query: 'has:attachment' })));
  await index.setMeta('history_id', startHistory);
  await index.setMeta('last_sync', Math.trunc(Date.now() / 1000));
  stats.mode = mode;
  stats.duration = Math.round((Date.now() / 1000 - started) * 10) / 10;
  return stats;
}
