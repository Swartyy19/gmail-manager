// Boîte Gmail de démonstration, entièrement fictive (portage de gmail_manager/demo.py).
// Même interface que GmailApi ; domaines *.example (RFC 2606) inventés ; aucune requête réseau.
// L'état est conservé dans le stockage local du navigateur.
import { kvGet, kvSet } from './db.js';
import { GmailError, HistoryExpired } from './gmail.js';

const DAY = 86400;
const SYSTEM_LABELS = ['INBOX', 'SENT', 'DRAFT', 'SPAM', 'TRASH', 'UNREAD', 'STARRED', 'IMPORTANT',
  'CATEGORY_PERSONAL', 'CATEGORY_SOCIAL', 'CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS', 'CHAT'];
const USER_LABELS = { Label_1: 'Projets', Label_2: 'Factures', Label_3: 'Voyages' };

// [nom, adresse, catégorie, messages/mois, taux de lecture, désabonnement, objets]
const SENDERS = [
  ['Maison Lumen', 'news@maison-lumen.example', 'CATEGORY_PROMOTIONS', 8, 0.05, 'one-click',
    ["Jusqu'à -40 % sur la nouvelle collection", 'Livraison offerte ce week-end', 'Ventes privées : dernières heures', 'Nos nouveautés de saison', 'Code promo exclusif pour vous']],
  ['Atelier Cobalt', 'offres@atelier-cobalt.example', 'CATEGORY_PROMOTIONS', 12, 0.02, 'one-click-esp',
    ['Black Friday : -50 % sur tout', 'Offre limitée : profitez-en', "Soldes d'hiver : jusqu'à -60 %", 'Bon plan du jour', 'Dernière chance : stock limité']],
  ['Le Fil Tech', 'newsletter@lefiltech.example', 'CATEGORY_UPDATES', 4, 0.35, 'one-click',
    ["Le Fil Tech #{n} — l'actualité de la semaine", 'Le Fil Tech #{n} — IA, matériel et logiciels']],
  ['Courrier Vert', 'hello@courriervert.example', 'CATEGORY_PROMOTIONS', 3, 0.1, 'mailto', ['Votre lettre mensuelle Courrier Vert', 'Recettes de saison et bons plans']],
  ['Sportiva Club', 'promo@sportiva.example', 'CATEGORY_PROMOTIONS', 6, 0.0, 'web',
    ['Nouvelle collection running', 'Profitez de -30 % sur les chaussures', "Votre programme d'entraînement"]],
  ['Voyages Horizon', 'deals@voyages-horizon.example', 'CATEGORY_PROMOTIONS', 5, 0.0, 'one-click-unverified',
    ['Offres spéciales : séjours à petit prix', 'Dernière minute : -35 % sur les vols']],
  ['Réseau Pro', 'notifications@reseaupro.example', 'CATEGORY_SOCIAL', 20, 0.15, 'web',
    ['Vous apparaissez dans 12 recherches', "Nouvelles offres d'emploi pour vous", 'Suggestions de contacts', 'Une personne a consulté votre profil']],
  ['Vidéo Live', 'no-reply@videolive.example', 'CATEGORY_SOCIAL', 15, 0.05, 'one-click', ['Votre créateur favori est en direct', 'Nouvelle vidéo publiée', 'Rediffusion disponible']],
  ['Cloud Drive', 'no-reply@clouddrive.example', 'CATEGORY_UPDATES', 3, 0.6, 'none', ['Votre espace de stockage est presque plein', 'Nouveau fichier partagé avec vous']],
  ['Forum Méca', 'digest@forum-meca.example', 'CATEGORY_FORUMS', 4, 0.4, 'one-click', ['Résumé hebdomadaire du forum', 'Nouvelle réponse dans « Calcul de flexion »']],
  ['Banque Azur', 'alertes@banque-azur.example', 'CATEGORY_UPDATES', 2, 0.9, 'none', ['Votre relevé de compte est disponible', 'Alerte de sécurité : nouvelle connexion']],
  ['Boutique Orion', 'commandes@boutique-orion.example', 'CATEGORY_UPDATES', 1, 1.0, 'none',
    ['Confirmation de commande n°{n}', 'Votre colis a été expédié', 'Votre facture n°{n} est disponible']],
  ['Rail Express', 'billets@rail-express.example', 'CATEGORY_UPDATES', 0.5, 1.0, 'none', ['Votre billet de train — e-billet', 'Confirmation de réservation']],
  ['Scolarité — Université de Démonstration', 'scolarite@univ-demo.example', 'CATEGORY_PERSONAL', 2, 0.95, 'none',
    ['Calendrier des examens', 'Inscription pédagogique : rappel', 'Convocation aux partiels']],
  ['Camille Martin', 'camille.martin@perso-demo.example', 'CATEGORY_PERSONAL', 2, 1.0, 'none', ['Re: Week-end à la montagne', 'Photos du week-end', 'On se retrouve samedi ?']],
  ['Lucas Bernard', 'lucas.bernard@perso-demo.example', 'CATEGORY_PERSONAL', 1, 1.0, 'none', ["Projet de fin d'année", 'Re: Compte rendu de réunion']],
  ['Studio Pixel', 'hello@studiopixel.example', 'CATEGORY_PROMOTIONS', 4, 0.0, 'one-click', ['Nouveaux modèles disponibles', 'Offre spéciale abonnés : -20 %']],
  ['Gazette Locale', 'info@gazette-locale.example', 'CATEGORY_UPDATES', 8, 0.0, 'one-click', ['La Gazette du jour', 'Les titres de la semaine']],
];
const SPAMMERS = [
  ['Gagnant Officiel', 'winner@lotto-gratuit.example', ['Félicitations, vous avez gagné 5 000 €', 'Réclamez votre prix']],
  ['Offre Incroyable', 'promo@deal-incroyable.example', ["Gagnez de l'argent facilement", 'Dernière chance !!!']],
];

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
function seeded(seed) {
  let a = seed >>> 0;
  const random = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { random, uniform: (lo, hi) => lo + (hi - lo) * random(), randint: (lo, hi) => lo + Math.floor(random() * (hi - lo + 1)),
    choice: list => list[Math.floor(random() * list.length)] };
}

const b64 = text => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const escapeHtml = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class DemoGmail {
  static async open(account) {
    const demo = new DemoGmail(account);
    demo.state = await kvGet(demo.key);
    if (!demo.state) { demo.state = demo.generate(Date.now() / 1000); await demo.save(); }
    return demo;
  }

  constructor(account) { this.account = account; this.key = `demo:${account}`; }
  save() { return kvSet(this.key, this.state); }

  generate(now) {
    const rng = seeded(2026);
    const messages = {};
    let counter = 0;
    const add = (name, email, subject, labels, date, { size, unsub, auth = 'pass', attachment = false, to } = {}) => {
      const domain = email.split('@')[1];
      const mid = `demo${(++counter).toString(16).padStart(6, '0')}`;
      const headers = [
        { name: 'Authentication-Results', value: auth === 'pass'
          ? `mx.google.com; dkim=pass header.i=@${domain}; spf=pass; dmarc=pass header.from=${domain}`
          : `mx.google.com; dkim=fail header.i=@${domain}; spf=fail; dmarc=fail header.from=${domain}` },
        { name: 'From', value: `${name} <${email}>` },
        { name: 'To', value: to || this.account },
        { name: 'Subject', value: subject },
      ];
      if (unsub) {
        const [kind, host] = unsub;
        if (['one-click', 'one-click-esp', 'one-click-unverified'].includes(kind)) {
          headers.push({ name: 'List-Unsubscribe', value: `<https://${host}/desabonnement?u=${mid}>, <mailto:stop@${domain}>` });
          headers.push({ name: 'List-Unsubscribe-Post', value: 'List-Unsubscribe=One-Click' });
          const signed = kind !== 'one-click-unverified' ? 'from:to:subject:list-unsubscribe:list-unsubscribe-post' : 'from:to:subject';
          headers.push({ name: 'DKIM-Signature', value: `v=1; a=rsa-sha256; d=${domain}; s=demo; h=${signed}; b=ZGVtbw==` });
        } else if (kind === 'mailto') headers.push({ name: 'List-Unsubscribe', value: `<mailto:desabonnement@${domain}?subject=unsubscribe>` });
        else if (kind === 'web') headers.push({ name: 'List-Unsubscribe', value: `<https://${domain}/preferences?id=${mid}>` });
        headers.push({ name: 'List-ID', value: `<newsletter.${domain}>` });
        headers.push({ name: 'Precedence', value: 'bulk' });
      }
      const body = `${subject}. Ceci est un message fictif généré pour la démonstration de Gmail Manager 2.0.`;
      messages[mid] = { id: mid, threadId: mid, labelIds: [...new Set(labels)].sort(), snippet: body.slice(0, 160),
        internalDate: String(Math.trunc(date * 1000)), sizeEstimate: size || rng.randint(4000, 90000),
        payload: { headers }, attachment, body };
      return mid;
    };

    const start = now - 3 * 365 * DAY;
    for (const [name, email, cat, perMonth, readRate, unsub, subjects] of SENDERS) {
      const domain = email.split('@')[1];
      const host = unsub === 'one-click-esp' ? 'envoi.routeur-mail.example' : domain;
      const count = Math.max(1, Math.trunc(perMonth * 36 * rng.uniform(0.6, 1.0)));
      const firstDate = perMonth >= 3 ? start + rng.uniform(0, 365 * DAY) : start;
      for (let n = 0; n < count; n++) {
        const date = rng.uniform(firstDate, now - rng.uniform(0, 2 * DAY));
        // Les newsletters ne sont plus ouvertes ces derniers mois pour certains expéditeurs.
        const rate = date < now - 120 * DAY ? readRate : readRate * 0.3;
        const labels = new Set([cat]);
        if (rng.random() > rate) labels.add('UNREAD');
        if (cat === 'CATEGORY_PERSONAL' || date > now - 200 * DAY || rng.random() < 0.25) labels.add('INBOX');
        if (cat === 'CATEGORY_PERSONAL' && rng.random() < 0.6) labels.add('IMPORTANT');
        const subject = rng.choice(subjects).replace('{n}', String(1000 + n));
        let size, attachment = false;
        if (subject.includes('Photos') || subject.toLowerCase().includes('facture') || subject.toLowerCase().includes('billet')) {
          attachment = true;
          size = subject.includes('Photos') ? rng.randint(6, 18) * 1048576 : rng.randint(80000, 400000);
        }
        if (name === 'Boutique Orion' && rng.random() < 0.4) labels.add('Label_2');
        if (name === 'Rail Express') labels.add('Label_3');
        if (name === 'Lucas Bernard' && rng.random() < 0.5) labels.add('Label_1');
        if (cat === 'CATEGORY_PERSONAL' && rng.random() < 0.15) labels.add('STARRED');
        add(name, email, subject, labels, date, { size, unsub: unsub !== 'none' ? [unsub, host] : null, attachment });
      }
      if (cat === 'CATEGORY_PERSONAL' && email.includes('perso-demo')) {
        for (let i = 0; i < 6; i++) add('Moi', this.account, 'Re: ' + rng.choice(subjects), ['SENT'], rng.uniform(start, now), { to: `${name} <${email}>` });
      }
    }
    for (const [name, email, subjects] of SPAMMERS) {
      const count = rng.randint(8, 14);
      for (let i = 0; i < count; i++) {
        const labels = ['UNREAD', 'CATEGORY_PROMOTIONS', email.startsWith('winner') ? 'SPAM' : 'INBOX'];
        add(name, email, rng.choice(subjects), labels, rng.uniform(now - 200 * DAY, now), { auth: 'fail', unsub: ['web', email.split('@')[1]] });
      }
    }
    for (let i = 0; i < 25; i++) add('Moi', this.account, 'Corbeille de démonstration', ['TRASH'], rng.uniform(start, now));
    for (const subject of ['Rapport annuel (PDF)', 'Vidéo de présentation', 'Archive des plans CAO']) {
      add('Lucas Bernard', 'lucas.bernard@perso-demo.example', subject, ['INBOX', 'CATEGORY_PERSONAL'],
        rng.uniform(start, now - 400 * DAY), { size: rng.randint(9, 24) * 1048576, attachment: true });
    }
    return { messages, history_id: 1000, history: [], filters: [], labels: { ...USER_LABELS }, sent: [] };
  }

  record(mid) {
    this.state.history_id += 1;
    this.state.history.push({ id: String(this.state.history_id), labelsAdded: [{ message: { id: mid, threadId: mid, labelIds: [] }, labelIds: [] }] });
    this.state.history = this.state.history.slice(-5000);
  }

  // -- Lecture -----------------------------------------------------------------
  async profile() {
    const total = Object.values(this.state.messages).filter(m => !m.labelIds.includes('SPAM') && !m.labelIds.includes('TRASH')).length;
    return { emailAddress: this.account, messagesTotal: total, threadsTotal: total, historyId: String(this.state.history_id) };
  }

  matches(message, query, labelIds, includeSpamTrash) {
    const labels = new Set(message.labelIds);
    if (!includeSpamTrash && (labels.has('SPAM') || labels.has('TRASH'))) return false;
    if (labelIds && !labelIds.every(l => labels.has(l))) return false;
    for (const token of (query || '').split(/\s+/).filter(Boolean)) {
      if (token === 'has:attachment' && !message.attachment) return false;
      if (!token.startsWith('has:') && !token.startsWith('-') && !token.includes(':')) {
        const blob = (JSON.stringify(message.payload.headers) + message.body).toLowerCase();
        if (!blob.includes(token.toLowerCase())) return false;
      }
    }
    return true;
  }

  async *listIds({ query, labelIds, includeSpamTrash = false, limit } = {}) {
    let ids = Object.values(this.state.messages).filter(m => this.matches(m, query, labelIds, includeSpamTrash))
      .sort((a, b) => Number(b.internalDate) - Number(a.internalDate)).map(m => m.id);
    if (limit) ids = ids.slice(0, limit);
    for (let i = 0; i < ids.length; i += 500) yield ids.slice(i, i + 500);
    if (!ids.length) yield [];
  }

  async allIds(options) { const ids = []; for await (const page of this.listIds(options)) ids.push(...page); return ids; }

  async getMetadata(ids) {
    const result = {};
    for (const id of ids) {
      const m = this.state.messages[id];
      result[id] = m ? { id: m.id, threadId: m.threadId, labelIds: [...m.labelIds], snippet: m.snippet, internalDate: m.internalDate,
        sizeEstimate: m.sizeEstimate, payload: m.payload } : null;
    }
    return result;
  }

  async getFull(id) {
    const m = this.state.messages[id];
    if (!m) throw new GmailError('Élément introuvable dans Gmail (déjà supprimé ou déplacé).');
    const subject = m.payload.headers.find(h => h.name === 'Subject').value;
    const html = `<div style='font-family:Segoe UI,Arial;padding:24px;color:#222'><h2 style='margin-top:0'>${escapeHtml(subject)}</h2>`
      + `<p>${escapeHtml(m.body)}</p><p style='color:#888;font-size:12px'>Message fictif — mode démonstration.</p>`
      + "<img src='https://tracker.example/pixel.gif' width='1' height='1'></div>";
    const parts = [{ mimeType: 'text/plain', body: { data: b64(m.body) } }, { mimeType: 'text/html', body: { data: b64(html) } }];
    let payload = { mimeType: 'multipart/alternative', headers: m.payload.headers, parts };
    if (m.attachment) {
      payload = { mimeType: 'multipart/mixed', headers: m.payload.headers, parts: [{ mimeType: 'multipart/alternative', parts },
        { mimeType: 'application/pdf', filename: 'document-demo.pdf', body: { attachmentId: 'demo-att', size: m.sizeEstimate } }] };
    }
    return { id: m.id, threadId: m.threadId, labelIds: [...m.labelIds], snippet: m.snippet, internalDate: m.internalDate, sizeEstimate: m.sizeEstimate, payload };
  }

  async history(startHistoryId) {
    const start = Number(startHistoryId);
    const h = this.state.history;
    if (h.length && Number(h[0].id) > start + 1 && start < 1000) throw new HistoryExpired();
    const records = structuredClone(h.filter(r => Number(r.id) > start));
    for (const record of records) {
      for (const key of ['labelsAdded', 'messagesAdded']) {
        for (const item of record[key] || []) {
          const current = this.state.messages[item.message.id];
          if (current) item.message.labelIds = [...current.labelIds];
        }
      }
    }
    return [records, String(this.state.history_id)];
  }

  async labels() {
    return [...SYSTEM_LABELS.map(l => ({ id: l, name: l, type: 'system' })),
      ...Object.entries(this.state.labels).map(([id, name]) => ({ id, name, type: 'user' }))];
  }

  async labelDetails(id) {
    const msgs = Object.values(this.state.messages).filter(m => m.labelIds.includes(id));
    return { id, name: this.state.labels[id] || id, type: id.startsWith('Label_') ? 'user' : 'system',
      messagesTotal: msgs.length, messagesUnread: msgs.filter(m => m.labelIds.includes('UNREAD')).length, threadsTotal: msgs.length };
  }

  async filters() { return structuredClone(this.state.filters); }

  // -- Écriture (simulée localement) --------------------------------------------
  async batchModify(ids, add = [], remove = []) {
    for (const id of ids) {
      const m = this.state.messages[id];
      if (!m) continue;
      m.labelIds = [...new Set([...m.labelIds, ...add])].filter(l => !remove.includes(l)).sort();
      this.record(id);
    }
    await this.save();
  }

  async trash(ids, restore = false) {
    const done = [];
    for (const id of ids) {
      const m = this.state.messages[id];
      if (!m) continue;
      const labels = new Set(m.labelIds);
      if (restore) labels.delete('TRASH'); else labels.add('TRASH');
      m.labelIds = [...labels].sort();
      this.record(id);
      done.push(id);
    }
    await this.save();
    return [done, {}];
  }

  async createLabel(name) {
    for (const [id, value] of Object.entries(this.state.labels)) if (value === name) return { id, name: value };
    let id = `Label_${Object.keys(this.state.labels).length + 1}`;
    while (id in this.state.labels) id += '0';
    this.state.labels[id] = name;
    await this.save();
    return { id, name, type: 'user' };
  }

  async createFilter(criteria, action) {
    const item = { id: `demo-filter-${this.state.filters.length + 1}`, criteria, action };
    this.state.filters.push(item);
    await this.save();
    return item;
  }

  async sendRaw() {
    this.state.sent.push(Math.trunc(Date.now() / 1000));
    await this.save();
    return { id: 'demo-sent', labelIds: ['SENT'] };
  }
}
