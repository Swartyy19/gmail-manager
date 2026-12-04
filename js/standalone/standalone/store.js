// Index local d'un compte (équivalent de gmail_manager/index.py) : métadonnées, file de synchronisation,
// libellés, journal, listes, désabonnements, règles. Tout est chargé en mémoire et écrit dans IndexedDB.
// Le contenu des e-mails (corps, pièces jointes) n'est jamais stocké.
import { openDb, deleteDb, getAll, putMany, put, deleteMany, clearStore } from './db.js';
import { packLabels, unpackLabels, visible } from './analysis.js';

const STORES = {
  messages: { keyPath: 'id' }, pending: { keyPath: 'id' }, meta: { keyPath: 'key' }, labels: { keyPath: 'id' },
  journal: { keyPath: 'id', autoIncrement: true }, lists: { keyPath: 'email' }, unsubs: { keyPath: 'email' },
  rules: { keyPath: 'id', autoIncrement: true },
};
export const dbName = email => `gm2-account:${email.toLowerCase()}`;
const now = () => Math.trunc(Date.now() / 1000);

export class Index {
  static async open(email) {
    const index = new Index();
    index.db = await openDb(dbName(email), STORES);
    const [messages, pending, meta, labels, journal, lists, unsubs, rules] = await Promise.all(
      Object.keys(STORES).map(store => getAll(index.db, store)));
    index.messages = new Map(messages.map(m => [m.id, m]));
    index.pending = new Map(pending.map(p => [p.id, p.rank]));
    index.meta = new Map(meta.map(m => [m.key, m.value]));
    index.labelList = labels;
    index.journalList = journal.sort((a, b) => a.id - b.id);
    index.lists = new Map(lists.map(l => [l.email, l.list]));
    index.unsubs = new Map(unsubs.map(u => [u.email, u]));
    index.ruleList = rules.sort((a, b) => a.id - b.id);
    index.version = 0; // Incrémenté à chaque écriture de messages (invalidation des caches)
    return index;
  }

  close() { this.db?.close(); }
  static destroy(email) { return deleteDb(dbName(email)); }

  // -- Méta ------------------------------------------------------------
  getMeta(key, fallback = null) { return this.meta.has(key) ? structuredClone(this.meta.get(key)) : fallback; }
  async setMeta(key, value) { this.meta.set(key, value); await put(this.db, 'meta', { key, value }); }

  // -- Messages ----------------------------------------------------------
  async upsertMessages(rows) {
    if (!rows.length) return;
    for (const row of rows) { this.messages.set(row.id, row); this.pending.delete(row.id); }
    this.version++;
    await putMany(this.db, 'messages', rows);
    await deleteMany(this.db, 'pending', rows.map(r => r.id));
  }

  async deleteMessages(ids) {
    ids = [...ids];
    for (const id of ids) { this.messages.delete(id); this.pending.delete(id); }
    this.version++;
    await deleteMany(this.db, 'messages', ids);
    await deleteMany(this.db, 'pending', ids);
  }

  /** updates : Map(id → Set(libellés)) */
  async setLabels(updates) {
    const rows = [];
    for (const [id, labels] of updates) {
      const row = this.messages.get(id);
      if (!row) continue;
      row.labels = packLabels(labels);
      rows.push(row);
    }
    this.version++;
    await putMany(this.db, 'messages', rows);
  }

  async modifyLabels(ids, add = [], remove = []) {
    const updates = new Map();
    for (const id of ids) {
      const row = this.messages.get(id);
      if (!row) continue;
      const labels = unpackLabels(row.labels);
      add.forEach(l => labels.add(l));
      remove.forEach(l => labels.delete(l));
      updates.set(id, labels);
    }
    await this.setLabels(updates);
  }

  labelsOf(ids) {
    const result = new Map();
    for (const id of ids) { const row = this.messages.get(id); if (row) result.set(id, unpackLabels(row.labels)); }
    return result;
  }

  async setAttachments(ids) {
    const changed = [];
    for (const row of this.messages.values()) {
      const value = ids.has(row.id) ? 1 : 0;
      if (row.has_attachment !== value) { row.has_attachment = value; changed.push(row); }
    }
    this.version++;
    await putMany(this.db, 'messages', changed);
  }

  knownIds() { return new Set(this.messages.keys()); }
  count(onlyVisible = true) { return onlyVisible ? this.allRows().length : this.messages.size; }
  allRows(onlyVisible = true) {
    const rows = [...this.messages.values()];
    return onlyVisible ? rows.filter(visible) : rows;
  }
  rowsByIds(ids) { return ids.map(id => this.messages.get(id)).filter(Boolean); }

  // -- File d'attente de synchronisation ---------------------------------
  async addPending(idsWithRank) {
    const added = [];
    for (const [id, rank] of idsWithRank) if (!this.pending.has(id)) { this.pending.set(id, rank); added.push({ id, rank }); }
    await putMany(this.db, 'pending', added);
  }
  pendingBatch(size) { return [...this.pending.entries()].sort((a, b) => a[1] - b[1]).slice(0, size).map(([id]) => id); }
  pendingCount() { return this.pending.size; }
  async dropPending(ids) { ids.forEach(id => this.pending.delete(id)); await deleteMany(this.db, 'pending', ids); }

  // -- Libellés ----------------------------------------------------------
  async saveLabels(labels) {
    this.labelList = labels.map(l => ({ id: l.id, name: l.name || l.id, type: l.type || 'user', total: l.messagesTotal ?? null,
      unread: l.messagesUnread ?? null, color: l.color?.backgroundColor ?? null }));
    await clearStore(this.db, 'labels');
    await putMany(this.db, 'labels', this.labelList);
  }
  labels() {
    return [...this.labelList].sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type < b.type ? 1 : -1)).map(l => ({ ...l }));
  }

  // -- Journal -----------------------------------------------------------
  async log(action, title, count, status, detail = {}, undo = null) {
    const entry = { created: now(), action, title, count, status, detail, undo, undone: 0 };
    entry.id = await put(this.db, 'journal', entry);
    this.journalList.push(entry);
    return entry.id;
  }
  journal(limit = 200, since = null) {
    return this.journalList.filter(e => !since || e.created >= since).slice(-limit).reverse()
      .map(({ undo, ...e }) => ({ ...structuredClone(e), can_undo: Boolean(undo) && !e.undone }));
  }
  journalEntry(id) { const e = this.journalList.find(x => x.id === id); return e ? structuredClone(e) : null; }
  async markUndone(id) {
    const e = this.journalList.find(x => x.id === id);
    if (e) { e.undone = 1; await put(this.db, 'journal', e); }
  }

  // -- Listes d'expéditeurs ------------------------------------------------
  senderLists() { return Object.fromEntries(this.lists); }
  async setSenderList(emails, list) {
    if (!list || list === 'none') {
      emails.forEach(e => this.lists.delete(e));
      await deleteMany(this.db, 'lists', emails);
    } else {
      emails.forEach(e => this.lists.set(e, list));
      await putMany(this.db, 'lists', emails.map(email => ({ email, list, created: now() })));
    }
  }

  // -- Désabonnements ----------------------------------------------------
  unsubscribes() { return Object.fromEntries([...this.unsubs].map(([k, v]) => [k, { ...v }])); }
  async saveUnsubscribe(email, method, status, detail) {
    const record = { email, method, status, detail, requested_at: now() };
    this.unsubs.set(email, record);
    await put(this.db, 'unsubs', record);
  }

  // -- Règles --------------------------------------------------------------
  rules() { return structuredClone(this.ruleList); }
  async saveRule(rule) {
    const existing = rule.id ? this.ruleList.find(r => r.id === Number(rule.id)) : null;
    const value = { ...(existing || { created: now(), last_run: null }), name: rule.name, enabled: Boolean(rule.enabled),
      conditions: rule.conditions, action: rule.action };
    if (existing) value.id = existing.id;
    value.id = await put(this.db, 'rules', value);
    if (existing) Object.assign(existing, value); else this.ruleList.push(value);
    return value.id;
  }
  async deleteRule(id) { this.ruleList = this.ruleList.filter(r => r.id !== id); await deleteMany(this.db, 'rules', [id]); }
  async touchRule(id) {
    const r = this.ruleList.find(x => x.id === id);
    if (r) { r.last_run = now(); await put(this.db, 'rules', r); }
  }
}
