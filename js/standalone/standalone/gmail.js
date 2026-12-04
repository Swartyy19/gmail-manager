// Accès direct à l'API Gmail officielle depuis le navigateur (portage de gmail_manager/gmail_client.py).
// Les requêtes partent de l'iPhone vers Google, sans aucun serveur intermédiaire.

export class GmailError extends Error {}
export class HistoryExpired extends Error {}

// Coût en unités de quota (guide « Gmail API quotas », vérifié le 2026-12-04).
export const COST = {
  profile: 1, list: 5, get: 20, get_full: 60, history: 2, labels: 1,
  label_create: 5, batch_modify: 50, trash: 20, untrash: 5, filters: 5, send: 100,
};
// Limite officielle : 6 000 unités par minute et par utilisateur ; on en utilise 95 %.
export const QUOTA_PER_MINUTE = 5700;
const METADATA_HEADERS = ['From', 'To', 'Subject', 'List-Unsubscribe', 'List-Unsubscribe-Post', 'List-ID',
  'Precedence', 'Auto-Submitted', 'Authentication-Results', 'DKIM-Signature'];
const METADATA_FIELDS = 'id,threadId,labelIds,snippet,internalDate,sizeEstimate,payload/headers';
const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Fenêtre glissante d'une minute partagée par toutes les requêtes. */
export class QuotaBudget {
  constructor(perMinute = QUOTA_PER_MINUTE) { this.perMinute = perMinute; this.events = []; this.queue = Promise.resolve(); }

  reserve(units) {
    // File d'attente : les réservations sont servies dans l'ordre, sans dépasser le budget.
    const run = async () => {
      units = Math.min(units, this.perMinute);
      for (;;) {
        const now = performance.now() / 1000;
        while (this.events.length && this.events[0][0] <= now - 60) this.events.shift();
        const used = this.events.reduce((sum, [, cost]) => sum + cost, 0);
        if (used + units <= this.perMinute) { this.events.push([now, units]); return; }
        let excess = used + units - this.perMinute, delay = 0.2;
        for (const [stamp, cost] of this.events) { excess -= cost; if (excess <= 0) { delay = Math.max(0.2, stamp + 60 - now); break; } }
        await sleep(Math.min(delay, 5) * 1000);
      }
    };
    const next = this.queue.then(run);
    this.queue = next.catch(() => {});
    return next;
  }
}

const TRANSIENT = new Set([408, 429, 500, 502, 503, 504]);

function reasonsOf(body) {
  const reasons = new Set();
  const error = body?.error || {};
  for (const field of ['errors', 'details']) for (const entry of error[field] || []) if (entry?.reason) reasons.add(entry.reason);
  return reasons;
}

function isTransient(status, body) {
  if (TRANSIENT.has(status)) return true;
  if (status === 403) return [...reasonsOf(body)].some(r => ['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded'].includes(r));
  return status === 0; // Erreur réseau
}

/** Traduit une erreur Google en message français, sans exposer le corps de réponse. */
export function describe(status, body) {
  const reasons = reasonsOf(body);
  if (['accessNotConfigured', 'SERVICE_DISABLED', 'API_DISABLED'].some(r => reasons.has(r))) return "L'API Gmail n'est pas activée dans le projet Google Cloud du client OAuth.";
  if (reasons.has('insufficientPermissions') || reasons.has('ACCESS_TOKEN_SCOPE_INSUFFICIENT') || status === 403) return "L'autorisation accordée ne couvre pas cette opération.";
  if (status === 401) return 'Autorisation expirée ou révoquée : touchez « Renouveler » pour vous reconnecter.';
  if (status === 404) return 'Élément introuvable dans Gmail (déjà supprimé ou déplacé).';
  if (status === 429) return 'Limite de requêtes Gmail atteinte : réessayez dans une minute.';
  if (status === 0) return 'Connexion réseau impossible avec Gmail.';
  return `Erreur Gmail (${status || 'inconnue'}).`;
}

/** Exécute des tâches avec un nombre limité de requêtes simultanées. */
async function pool(items, limit, worker) {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) { const item = items[index++]; await worker(item); }
  });
  await Promise.all(runners);
}

export class GmailApi {
  /** token(role) : promesse d'un jeton d'accès valide couvrant ce rôle. */
  constructor(token, role, budget) { this.token = token; this.role = role; this.budget = budget || new QuotaBudget(); }

  async raw(method, path, { query, body, units, retry = true, allow404 = false } = {}) {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(query || {})) {
      if (v === undefined || v === null || v === '') continue;
      if (Array.isArray(v)) v.forEach(item => url.searchParams.append(k, item)); else url.searchParams.set(k, v);
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      await this.budget.reserve(units);
      const token = await this.token(this.role);
      let status = 0, data = null;
      try {
        const response = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
        status = response.status;
        data = response.status === 204 ? {} : await response.json().catch(() => ({}));
        if (response.ok) return data;
        if (status === 404 && allow404) return null;
      } catch { status = 0; }
      if (!retry || attempt === 4 || !isTransient(status, data)) {
        const error = new GmailError(describe(status, data));
        error.status = status;
        throw error;
      }
      await sleep(Math.min(30, 2 ** attempt + Math.random()) * 1000);
    }
    throw new GmailError('Gmail ne répond pas.');
  }

  // -- Lecture -----------------------------------------------------------
  profile() { return this.raw('GET', '/profile', { units: COST.profile }); }

  /** Génère les identifiants page par page (500 par page). */
  async *listIds({ query, labelIds, includeSpamTrash = false, limit } = {}) {
    const params = { includeSpamTrash, fields: 'nextPageToken,messages(id)', maxResults: 500, q: query, labelIds };
    let count = 0;
    for (;;) {
      const page = await this.raw('GET', '/messages', { query: params, units: COST.list });
      let ids = (page.messages || []).map(m => m.id);
      if (limit) ids = ids.slice(0, Math.max(0, limit - count));
      count += ids.length;
      yield ids;
      if (!page.nextPageToken || (limit && count >= limit)) return;
      params.pageToken = page.nextPageToken;
    }
  }

  async allIds(options) {
    const ids = [];
    for await (const page of this.listIds(options)) ids.push(...page);
    return ids;
  }

  /** Métadonnées de plusieurs messages : { id: message | null }. */
  async getMetadata(ids) {
    const results = {}, errors = {};
    await pool(ids, 8, async id => {
      try {
        results[id] = await this.raw('GET', `/messages/${encodeURIComponent(id)}`, {
          query: { format: 'metadata', metadataHeaders: METADATA_HEADERS, fields: METADATA_FIELDS }, units: COST.get, allow404: true });
      } catch (error) { errors[id] = error.message; }
    });
    if (Object.keys(errors).length && !Object.keys(results).length) throw new GmailError(Object.values(errors)[0]);
    return results;
  }

  getFull(id) { return this.raw('GET', `/messages/${encodeURIComponent(id)}`, { query: { format: 'full' }, units: COST.get_full }); }

  async history(startHistoryId) {
    const params = { startHistoryId, maxResults: 500 };
    const records = [];
    let latest = startHistoryId;
    for (;;) {
      let page;
      try { page = await this.raw('GET', '/history', { query: params, units: COST.history }); } catch (error) {
        if (error.status === 404) throw new HistoryExpired();
        throw error;
      }
      records.push(...(page.history || []));
      latest = page.historyId || latest;
      if (!page.nextPageToken) return [records, latest];
      params.pageToken = page.nextPageToken;
    }
  }

  async labels() { return (await this.raw('GET', '/labels', { units: COST.labels })).labels || []; }
  labelDetails(id) { return this.raw('GET', `/labels/${encodeURIComponent(id)}`, { units: COST.labels }); }
  async filters() { return (await this.raw('GET', '/settings/filters', { units: COST.filters })).filter || []; }

  // -- Écriture (jamais rejouée automatiquement si non idempotente) ------
  async batchModify(ids, add = [], remove = []) {
    for (let i = 0; i < ids.length; i += 1000) {
      // batchModify est idempotent : une reprise ne peut pas produire d'effet double.
      await this.raw('POST', '/messages/batchModify', { body: { ids: ids.slice(i, i + 1000), addLabelIds: add, removeLabelIds: remove }, units: COST.batch_modify });
    }
  }

  async trash(ids, restore = false) {
    const done = [], errors = {};
    await pool(ids, 8, async id => {
      try {
        const r = await this.raw('POST', `/messages/${encodeURIComponent(id)}/${restore ? 'untrash' : 'trash'}`,
          { query: { fields: 'id,labelIds' }, units: restore ? COST.untrash : COST.trash, allow404: true });
        if (r) done.push(id);
      } catch (error) { errors[id] = error.message; }
    });
    return [done, errors];
  }

  createLabel(name) {
    return this.raw('POST', '/labels', { body: { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }, units: COST.label_create, retry: false });
  }
  createFilter(criteria, action) { return this.raw('POST', '/settings/filters', { body: { criteria, action }, units: COST.filters, retry: false }); }
  sendRaw(raw) { return this.raw('POST', '/messages/send', { body: { raw }, units: COST.send, retry: false }); }
}
