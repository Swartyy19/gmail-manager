// Analyse locale, déterministe et explicable des métadonnées (portage fidèle de gmail_manager/analysis.py).
// Aucune IA ni service tiers : des règles lisibles produisent des recommandations justifiées.

export const CATEGORIES = {
  CATEGORY_PERSONAL: 'Principale',
  CATEGORY_SOCIAL: 'Réseaux sociaux',
  CATEGORY_PROMOTIONS: 'Promotions',
  CATEGORY_UPDATES: 'Notifications',
  CATEGORY_FORUMS: 'Forums',
};
export const DAY = 86400;
const ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

const AD_OFFER = new RegExp(
  "[-−]\\s*\\d{1,2}\\s*%|\\b\\d{1,2}\\s*%\\s*(?:de|off|sur)\\b|" +
  "\\b(?:livraison offerte|livraison gratuite|frais de port offerts|remise immediate|" +
  "nouvelle collection|ventes? privees?|code promo|offre exclusive|offre limitee|offres? speciales?|" +
  "prix reduits?|jusqu'a|minuit seulement|command(?:ez|e) maintenant|bons? plans?|" +
  "black friday|cyber monday|soldes|precommandes? ouvertes|nouveautes|profitez|" +
  "dernier(?:e|es|s)? (?:chance|heures?)|stock limite|special offer|sale|discount|" +
  "exclusive offer|newsletter|promo(?:tion)?s?)\\b");
const TRANSACTION = new RegExp(
  "\\b(?:votre (?:commande|colis|facture|remboursement|paiement|reservation|billet)|" +
  "confirmation (?:de|d')\\s*(?:commande|paiement|inscription|reservation)|" +
  "commande (?:confirmee|expediee|livree|annulee|n[°o]|#|\\d)|" +
  "suivi (?:de commande|du colis)|remboursement (?:effectue|confirme|emis)|" +
  "(?:facture|recu|invoice|receipt) (?:n[°o]|\\d|pour|en piece jointe|disponible)|" +
  "order (?:confirmation|shipped|delivered|number)|your (?:order|receipt|invoice|refund|booking)|" +
  "code (?:de verification|de connexion)|verification code|reinitialisation (?:de votre |du )?mot de passe|" +
  "nouvelle connexion|alerte de securite|security alert|contrat de travail|relance de paiement)\\b");
// Termes trop fréquents dans les publicités pour protéger seuls un message commercial.
const AMBIGUOUS = new Set(['livraison', 'expedition', 'commande', 'votre commande', 'credit', 'remboursement',
  'refund', 'billet', 'reservation', 'inscription', 'entretien', 'examen', 'tracking',
  'check-in', 'contrat', 'assurance', 'banque', 'releve', 'itineraire']);
const NOTIF_LOCAL = /^(?:no-?reply|do-?not-?reply|notifications?|notify|alerts?|updates?|info|news|digest|mailer|bounce|automated|robot)\b/;
const NEWS_LOCAL = /^(?:news(?:letter)?s?|promo(?:tions?)?|marketing|offres?|deals?|hello|bonjour)\b/;

/** Minuscules sans accents, pour des comparaisons tolérantes (é = e, É = e). */
export function normal(text) {
  return (text || '').toLowerCase().replace(/ß/g, 'ss').replace(/’/g, "'").normalize('NFKD').replace(/[^\x00-\x7f]/g, '');
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
const W = '[A-Za-z0-9_]';

// -- Décodage d'en-têtes ------------------------------------------------------------------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function unescapeHtml(text) {
  return (text || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

/** Découpe une liste d'adresses en respectant guillemets et chevrons. */
function splitAddresses(value) {
  const parts = [];
  let current = '', quoted = false, angle = 0;
  for (const ch of value || '') {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '<') angle++;
    else if (!quoted && ch === '>') angle = Math.max(0, angle - 1);
    if (ch === ',' && !quoted && !angle) { parts.push(current); current = ''; } else current += ch;
  }
  parts.push(current);
  return parts.map(p => p.trim()).filter(Boolean);
}

/** Équivalent de email.utils.parseaddr : [nom, adresse]. */
export function parseAddr(value) {
  const text = (value || '').trim();
  const angle = text.match(/^(.*?)<([^<>]*)>\s*$/);
  if (angle) return [angle[1].trim().replace(/^"(.*)"$/, '$1').trim(), angle[2].trim()];
  const bare = text.match(/^\S+@\S+$/);
  return bare ? ['', text] : [text, ''];
}

function headersOf(item) {
  return (item.payload?.headers || []).map(h => [h.name || '', h.value || '']);
}
function first(headers, name) {
  const found = headers.find(([n]) => n.toLowerCase() === name);
  return found ? found[1] : '';
}

/** Lit le résultat d'authentification ajouté par Gmail (premier en-tête mx.google.com). */
export function parseAuth(headers) {
  const value = headers.find(([n, v]) => n.toLowerCase() === 'authentication-results' && /^\s*mx\.google\.com\s*;/i.test(v))?.[1];
  if (value === undefined) return ['none', new Set()];
  const parts = value.replace(/\s+/g, ' ').split(';').slice(1).map(p => p.trim());
  const dkim = new Set();
  let dmarc = null, spfFail = false;
  for (const part of parts) {
    const low = part.toLowerCase();
    if (low.startsWith('dkim=pass')) {
      const m = low.match(/header\.(?:i=@?|d=)([a-z0-9.-]+)/);
      if (m) dkim.add(m[1].split('@').pop());
    } else if (low.startsWith('dmarc=')) dmarc = low.split(' ')[0].split('=')[1];
    else if (low.startsWith('spf=fail') || low.startsWith('spf=softfail')) spfFail = true;
  }
  if (dmarc === 'pass') return ['pass', dkim];
  if (dmarc === 'fail' || (spfFail && !dkim.size)) return ['fail', dkim];
  return [dkim.size ? 'pass' : 'none', dkim];
}

/** Vrai si une signature DKIM validée par Gmail couvre les deux en-têtes RFC 8058. */
export function dkimCoversUnsubscribe(headers, validDomains) {
  for (const [name, value] of headers) {
    if (name.toLowerCase() !== 'dkim-signature') continue;
    const tags = {};
    for (const chunk of value.replace(/\s+/g, '').split(';')) {
      const i = chunk.indexOf('=');
      if (i > 0) tags[chunk.slice(0, i).toLowerCase()] = chunk.slice(i + 1);
    }
    const signed = new Set((tags.h || '').split(':').map(s => s.toLowerCase()));
    if (validDomains.has((tags.d || '').toLowerCase()) && signed.has('list-unsubscribe') && signed.has('list-unsubscribe-post')) return true;
  }
  return false;
}

export function parseMessage(item) {
  const headers = headersOf(item);
  let [name, address] = parseAddr(first(headers, 'from'));
  address = address.toLowerCase();
  if (!ADDRESS.test(address)) address = '';
  const labels = new Set(item.labelIds || []);
  const [auth, dkim] = parseAuth(headers);
  const precedence = first(headers, 'precedence').toLowerCase();
  const auto = first(headers, 'auto-submitted').toLowerCase();
  const posts = headers.filter(([n]) => n.toLowerCase() === 'list-unsubscribe-post').map(([, v]) => v.trim());
  const recipients = splitAddresses(first(headers, 'to')).map(a => parseAddr(a)[1].toLowerCase()).filter(Boolean).join(',').slice(0, 500);
  return {
    id: item.id,
    thread_id: item.threadId || '',
    internal_date: Number(item.internalDate || 0) || 0,
    sender_email: address,
    sender_name: (name || address.split('@')[0]).trim().replace(/^"+|"+$/g, '').slice(0, 200),
    sender_domain: address.includes('@') ? address.split('@')[1] : '',
    recipients,
    subject: (first(headers, 'subject') || '').slice(0, 500),
    snippet: unescapeHtml(item.snippet || '').slice(0, 300),
    labels: packLabels(labels),
    size: Number(item.sizeEstimate || 0) || 0,
    list_unsub: first(headers, 'list-unsubscribe').slice(0, 2000),
    list_unsub_post: posts.length === 1 ? posts[0] : '',
    list_id: first(headers, 'list-id').slice(0, 300),
    auth,
    dkim_covers: dkimCoversUnsubscribe(headers, dkim) ? 1 : 0,
    automated: (auto && auto !== 'no') || ['bulk', 'list', 'junk'].includes(precedence) ? 1 : 0,
    has_attachment: 0,
  };
}

// -- Libellés ----------------------------------------------------------------------
export const packLabels = labels => (labels && [...labels].length ? ' ' + [...new Set(labels)].sort().join(' ') + ' ' : ' ');
export const unpackLabels = value => new Set((value || '').split(' ').filter(Boolean));
export const hasLabel = (row, label) => row.labels.includes(` ${label} `);
// Messages visibles dans les vues : hors corbeille, spam, brouillons et discussions.
export const visible = row => !hasLabel(row, 'TRASH') && !hasLabel(row, 'SPAM') && !hasLabel(row, 'DRAFT') && !hasLabel(row, 'CHAT');

export function category(labels) {
  for (const key of Object.keys(CATEGORIES)) if (labels.has(key)) return key;
  return labels.has('INBOX') ? 'CATEGORY_PERSONAL' : '';
}

/** Paramètres nécessaires au calcul des protections. */
export class Context {
  constructor(settings, { keep = [], block = [], correspondents = new Set(), protectRules = [] } = {}) {
    this.settings = settings;
    this.keep = new Set(keep);
    this.block = new Set(block);
    this.correspondents = correspondents;
    this.protectRules = protectRules; // [[nom, prédicat]]
    this.terms = new Map();
    for (const [family, terms] of Object.entries(settings.protection || {})) {
      for (const term of terms) {
        const key = normal(term).trim();
        if (key && !this.terms.has(key)) this.terms.set(key, [family, term.trim()]);
      }
    }
    this.allTerms = Context.compile([...this.terms.keys()]);
    this.strictTerms = Context.compile([...this.terms.keys()].filter(k => !AMBIGUOUS.has(k)));
  }

  static compile(terms) {
    if (!terms.length) return null;
    const ordered = [...terms].sort((a, b) => b.length - a.length);
    return new RegExp(`(?<!${W})(${ordered.map(escapeRe).join('|')})(?!${W})`);
  }

  matchTerm(text, commercial) {
    const pattern = commercial ? this.strictTerms : this.allTerms;
    const found = pattern ? text.match(pattern) : null;
    return found ? this.terms.get(found[1]) : null;
  }
}

export function traits(row) {
  const labels = unpackLabels(row.labels);
  const text = normal(`${row.subject} ${row.snippet}`);
  const local = row.sender_email.split('@')[0];
  const newsletter = Boolean(row.list_unsub || row.list_id);
  const commercial = labels.has('CATEGORY_PROMOTIONS')
    || (AD_OFFER.test(text) && (newsletter || Boolean(row.automated)))
    || (newsletter && NEWS_LOCAL.test(local));
  const notification = !commercial && (Boolean(row.automated) || NOTIF_LOCAL.test(local)
    || labels.has('CATEGORY_UPDATES') || labels.has('CATEGORY_SOCIAL'));
  return [labels, text, newsletter, commercial, notification];
}

export const ATTACHMENT_REASON = 'Contient une pièce jointe';

/** Raison de protection d'un message, ou null. Les protections priment toujours. */
export function protection(row, ctx, pre) {
  const [labels, text, newsletter, commercial] = pre || traits(row);
  if (labels.has('SENT') || labels.has('DRAFT')) return 'Message envoyé ou brouillon';
  if (labels.has('STARRED')) return 'Message suivi (étoile)';
  for (const label of labels) if (label.startsWith('Label_')) return 'Classé dans un libellé personnel';
  if (ctx.keep.has(row.sender_email)) return 'Expéditeur à conserver';
  for (const [name, predicate] of ctx.protectRules) if (predicate(row)) return `Règle de conservation « ${name} »`;
  if (ctx.settings.protect_correspondents !== false && ctx.correspondents.has(row.sender_email)) return 'Correspondant (vous lui avez déjà écrit)';
  if (TRANSACTION.test(text)) return 'Transaction ou sécurité (commande, facture, code…)';
  const found = ctx.matchTerm(`${text} ${normal(row.sender_name)}`, commercial);
  if (found) return `${found[0]} : « ${found[1]} »`;
  if (ctx.settings.protect_attachments !== false && row.has_attachment) return ATTACHMENT_REASON;
  if ((labels.has('CATEGORY_PERSONAL') || category(labels) === 'CATEGORY_PERSONAL') && !newsletter
    && !row.automated && !commercial && labels.has('IMPORTANT')) return 'Communication personnelle importante';
  return null;
}

export function correspondents(rows) {
  const result = new Set();
  for (const row of rows) {
    if (hasLabel(row, 'SENT') && row.recipients) row.recipients.split(',').forEach(a => result.add(a));
  }
  return result;
}

// -- Nettoyage intelligent -----------------------------------------------------------
export const GROUPS = {
  promotions: ['Promotions obsolètes', 'Messages de la catégorie Promotions plus anciens que le seuil.', 'trash', 'safe'],
  newsletters: ['Newsletters non consultées', 'Newsletters restées non lues au-delà du délai.', 'trash', 'safe'],
  notifications: ['Notifications répétitives', 'Séries de notifications automatiques : les plus récentes sont conservées.', 'trash', 'safe'],
  commercial: ['Anciens messages commerciaux', 'Offres et communications commerciales anciennes.', 'trash', 'safe'],
  duplicates: ['E-mails potentiellement redondants', 'Même expéditeur et même objet : seul le plus récent est conservé.', 'archive', 'review'],
  large: ['Messages volumineux', 'Messages dépassant le seuil de taille. À examiner avant toute action.', 'archive', 'review'],
  inactive: ['Expéditeurs devenus inutiles', "Expéditeurs automatiques dont aucun message récent n'a été ouvert.", 'trash', 'review'],
  blocked: ['Expéditeurs bloqués', 'Messages des expéditeurs placés dans votre liste « à bloquer ».', 'trash', 'safe'],
};

const ageDays = (row, now) => (row.internal_date ? (now - row.internal_date / 1000) / DAY : 0);
const pushTo = (map, key, value) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
const mb = size => (size / 1048576).toFixed(1).replace('.', ',');

/** Calcule les catégories de nettoyage : [{clé: Map(id → raison)}, Map(id → protection)]. */
export function cleanupGroups(rows, ctx, now = Date.now() / 1000) {
  const th = ctx.settings.thresholds;
  const groups = Object.fromEntries(Object.keys(GROUPS).map(k => [k, new Map()]));
  const protectedIds = new Map();
  const info = new Map();
  for (const row of rows) {
    const pre = traits(row);
    info.set(row.id, pre);
    const reason = protection(row, ctx, pre);
    if (reason) protectedIds.set(row.id, reason);
  }
  const bySenderNotif = new Map(), bySubject = new Map(), bySender = new Map();
  for (const row of rows) {
    const [labels, , newsletter, commercial, notification] = info.get(row.id);
    const age = ageDays(row, now);
    const mid = row.id;
    if (row.sender_email) pushTo(bySender, row.sender_email, row);
    if (ctx.block.has(row.sender_email) && !protectedIds.has(mid)) groups.blocked.set(mid, 'Expéditeur placé dans la liste « à bloquer »');
    // Pour les messages volumineux, la seule présence d'une pièce jointe ne protège pas.
    const prot = protectedIds.get(mid);
    if (row.size >= th.large_mb * 1024 * 1024 && (prot === undefined || prot === ATTACHMENT_REASON)) {
      groups.large.set(mid, `Message de ${mb(row.size)} Mo` + (row.has_attachment ? ' avec pièce jointe' : ''));
    }
    if (protectedIds.has(mid)) continue;
    if (labels.has('CATEGORY_PROMOTIONS') && age > th.promotions_days) groups.promotions.set(mid, `Promotion reçue il y a ${Math.trunc(age)} jours`);
    if (newsletter && labels.has('UNREAD') && age > th.newsletter_days) groups.newsletters.set(mid, `Newsletter non lue depuis ${Math.trunc(age)} jours`);
    if (commercial && age > th.commercial_days) groups.commercial.set(mid, `Communication commerciale de plus de ${th.commercial_days} jours`);
    if (notification && row.sender_email) pushTo(bySenderNotif, row.sender_email, row);
    if (row.sender_email && (newsletter || row.automated || commercial || notification)) {
      const subject = normal(row.subject).replace(/\s+/g, ' ').trim();
      if (subject) pushTo(bySubject, `${row.sender_email}\u0000${subject}`, row);
    }
  }
  const keepN = th.notifications_keep, minN = th.notifications_min;
  for (const items of bySenderNotif.values()) {
    if (items.length < minN) continue;
    items.sort((a, b) => b.internal_date - a.internal_date);
    for (const row of items.slice(keepN)) {
      groups.notifications.set(row.id, `${items.length} notifications de cet expéditeur — les ${keepN} plus récentes sont conservées`);
    }
  }
  for (const items of bySubject.values()) {
    if (items.length < 2) continue;
    items.sort((a, b) => b.internal_date - a.internal_date);
    for (const row of items.slice(1)) groups.duplicates.set(row.id, `Objet identique reçu ${items.length} fois — le plus récent est conservé`);
  }
  const horizon = now - th.inactive_days * DAY;
  for (const items of bySender.values()) {
    const recent = items.filter(r => r.internal_date / 1000 >= horizon);
    const automatic = items.every(r => { const i = info.get(r.id); return i[2] || r.automated || i[3]; });
    if (recent.length >= 3 && automatic && recent.every(r => hasLabel(r, 'UNREAD'))) {
      for (const row of items) {
        if (!protectedIds.has(row.id)) groups.inactive.set(row.id, `Aucun des ${recent.length} messages des ${th.inactive_days} derniers jours n'a été ouvert`);
      }
    }
  }
  return [groups, protectedIds];
}

/** Compteur ordonné (équivalent de Counter.most_common : ex aequo dans l'ordre d'apparition). */
export function mostCommon(counter, n = Infinity) {
  return [...counter.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}
export const inc = (counter, key, by = 1) => counter.set(key, (counter.get(key) || 0) + by);

export function summarizeGroups(groups, byId) {
  const result = [];
  for (const [key, [title, description, action, level]] of Object.entries(GROUPS)) {
    const ids = groups[key] || new Map();
    if (key === 'blocked' && !ids.size) continue;
    let size = 0;
    const senders = new Map();
    for (const id of ids.keys()) {
      const row = byId.get(id);
      if (!row) continue;
      size += row.size;
      inc(senders, row.sender_email);
    }
    result.push({ key, title, description, action, level, count: ids.size, size,
      top_senders: mostCommon(senders, 3).map(([email, count]) => ({ email, count })) });
  }
  return result;
}

// -- Expéditeurs -----------------------------------------------------------------
export function senders(rows, lists = {}, unsubs = {}, spamSenders = new Set(), now = Date.now() / 1000) {
  const data = new Map();
  const yearAgo = now * 1000 - 365 * DAY * 1000;
  for (const row of rows) {
    const email = row.sender_email;
    if (!email || hasLabel(row, 'SENT')) continue;
    let entry = data.get(email);
    if (!entry) {
      entry = { email, name: row.sender_name, domain: row.sender_domain, count: 0, unread: 0, size: 0,
        first: row.internal_date, last: 0, newsletter: 0, commercial: 0, last_year: 0,
        categories: new Map(), unsub_row: null, auth_fail: 0 };
      data.set(email, entry);
    }
    const [labels, , newsletter, commercial] = traits(row);
    entry.count += 1;
    entry.unread += labels.has('UNREAD') ? 1 : 0;
    entry.size += row.size;
    entry.newsletter += newsletter ? 1 : 0;
    entry.commercial += commercial ? 1 : 0;
    entry.auth_fail += row.auth === 'fail' ? 1 : 0;
    inc(entry.categories, CATEGORIES[category(labels)] || 'Autre');
    if (row.internal_date >= yearAgo) entry.last_year += 1;
    entry.first = Math.min(entry.first, row.internal_date);
    if (row.internal_date >= entry.last) { entry.last = row.internal_date; entry.name = row.sender_name || entry.name; }
    if (row.list_unsub && (!entry.unsub_row || row.internal_date >= entry.unsub_row.internal_date)) entry.unsub_row = row;
  }
  const result = [];
  for (const [email, entry] of data) {
    const spanMonths = Math.max(1, (now * 1000 - Math.max(entry.first, yearAgo)) / (30.44 * DAY * 1000));
    entry.per_month = Math.round(entry.last_year / spanMonths * 10) / 10;
    entry.category = entry.categories.size ? mostCommon(entry.categories, 1)[0][0] : '';
    delete entry.categories;
    entry.list = lists[email] ?? null;
    entry.spam = spamSenders.has(email) || entry.auth_fail > 0;
    entry.unsubscribe = unsubs[email] ?? null;
    result.push(entry);
  }
  return result;
}

// -- Tableau de bord ---------------------------------------------------------------
export function monthlyVolume(rows, months = 24, now = Date.now()) {
  const d = new Date(now);
  let year = d.getFullYear(), month = d.getMonth() + 1;
  const keys = [];
  for (let i = 0; i < months; i++) {
    keys.push(`${year}-${String(month).padStart(2, '0')}`);
    if (--month === 0) { year -= 1; month = 12; }
  }
  keys.reverse();
  const received = new Map(), unread = new Map();
  for (const row of rows) {
    if (!row.internal_date || hasLabel(row, 'SENT')) continue;
    const s = new Date(row.internal_date);
    const key = `${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, '0')}`;
    inc(received, key);
    if (hasLabel(row, 'UNREAD')) inc(unread, key);
  }
  return keys.map(k => ({ month: k, received: received.get(k) || 0, unread: unread.get(k) || 0 }));
}
