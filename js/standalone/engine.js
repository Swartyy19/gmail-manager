// Moteur autonome : reçoit les mêmes appels « /api/… » que le serveur du PC (gmail_manager/server.py)
// et les traite dans le navigateur. L'interface existante fonctionne ainsi sans aucune modification de ses pages.
import * as service from './service.js';
import * as auth from './auth.js';
import { GmailError } from './gmail.js';
import { GROUPS } from './analysis.js';
import { DEFAULT_PROTECTION, ServiceError } from './service.js';

const VERSION = '2.0.0-iphone';
const USER_ERRORS = [ServiceError, GmailError, auth.AuthError];
const isUserError = error => USER_ERRORS.some(type => error instanceof type);

class Cancelled extends Error {}

class Job {
  constructor(id, kind, title, account) {
    Object.assign(this, { id, kind, title, account, status: 'running', progress: null, message: 'Démarrage…', result: null, error: null,
      started: Date.now() / 1000, finished: null, cancelled: false });
  }
  update(progress = null, message = null) { this.progress = progress; if (message) this.message = message; }
  check() { if (this.cancelled) throw new Cancelled(); }
  toDict() {
    const { id, kind, title, account, status, progress, message, result, error, started, finished } = this;
    return structuredClone({ id, kind, title, account, status, progress, message, result, error, started, finished });
  }
}

class JobManager {
  constructor() { this.jobs = new Map(); this.counter = 0; }
  start(kind, title, account, fn) {
    const job = new Job(String(++this.counter), kind, title, account);
    this.jobs.set(job.id, job);
    for (const id of [...this.jobs.keys()].slice(0, -50)) if (this.jobs.get(id).status !== 'running') this.jobs.delete(id);
    const lock = kind === 'sync' ? wakeLock() : Promise.resolve(null);
    (async () => {
      try { job.result = await fn(job); job.status = 'done'; } catch (error) {
        if (error instanceof Cancelled) { job.status = 'cancelled'; job.message = 'Opération interrompue.'; }
        else if (isUserError(error)) { job.status = 'error'; job.error = error.message; }
        else { console.error(`Tâche ${kind} en échec`, error); job.status = 'error'; job.error = 'Erreur inattendue.'; }
      } finally {
        job.finished = Date.now() / 1000;
        (await lock)?.release?.().catch(() => {});
      }
    })();
    return job;
  }
  get(id) { return this.jobs.get(String(id)); }
  running(account = null, kind = null) {
    return [...this.jobs.values()].filter(j => j.status === 'running' && (!account || j.account === account) && (!kind || j.kind === kind));
  }
  recent() { return [...this.jobs.values()].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 20).map(j => j.toDict()); }
}

/** Garde l'écran allumé pendant une synchronisation (si le navigateur le permet). */
async function wakeLock() {
  try { return await navigator.wakeLock?.request('screen'); } catch { return null; }
}

export class Engine {
  static async create() {
    const engine = new Engine();
    engine.app = await service.App.load();
    engine.jobs = new JobManager();
    engine.routes = [];
    const r = (method, pattern, handler) => engine.routes.push([method, new RegExp(`^${pattern}$`), handler.bind(engine)]);
    r('GET', '/api/state', engine.state);
    r('POST', '/api/heartbeat', () => ({ ok: true }));
    r('POST', '/api/accounts/select', engine.select);
    r('POST', '/api/accounts/demo', engine.demo);
    r('POST', '/api/accounts/connect', engine.connect);
    r('POST', '/api/accounts/authorize', engine.authorize);
    r('POST', '/api/accounts/renew', engine.renew);
    r('POST', '/api/accounts/disconnect', engine.disconnect);
    r('POST', '/api/oauth/client', engine.oauthClient);
    r('GET', '/api/dashboard', engine.dashboard);
    r('POST', '/api/sync', engine.sync);
    r('GET', '/api/jobs', () => ({ jobs: engine.jobs.recent() }));
    r('GET', '/api/jobs/(?<job>\\d+)', engine.job);
    r('POST', '/api/jobs/(?<job>\\d+)/cancel', engine.jobCancel);
    r('GET', '/api/messages', engine.messages);
    r('POST', '/api/messages/count', engine.messagesCount);
    r('GET', '/api/messages/(?<mid>[A-Za-z0-9_-]{1,64})', engine.message);
    r('POST', '/api/messages/(?<mid>[A-Za-z0-9_-]{1,64})/open', engine.messageOpen);
    r('POST', '/api/actions', engine.action);
    r('GET', '/api/senders', async () => ({ senders: service.sendersView(await engine.account()) }));
    r('POST', '/api/senders/list', engine.senderList);
    r('GET', '/api/subscriptions', async () => ({ subscriptions: service.subscriptionsView(await engine.account()) }));
    r('POST', '/api/unsubscribe', engine.unsubscribe);
    r('POST', '/api/unsubscribe/manual', async (p, body) => service.manualUnsubscribeUrl(await engine.account(), body.email));
    r('GET', '/api/cleanup', async () => service.cleanupView(await engine.account()));
    r('GET', '/api/labels', async () => ({ labels: (await engine.account()).index.labels() }));
    r('POST', '/api/labels', engine.labelCreate);
    r('GET', '/api/filters', async () => ({ filters: await service.listFilters(await engine.account()) }));
    r('POST', '/api/filters', async (p, body) => ({ filter: await service.createFilter(await engine.account(), body) }));
    r('GET', '/api/rules', async () => ({ rules: (await engine.account()).index.rules() }));
    r('POST', '/api/rules', engine.ruleSave);
    r('POST', '/api/rules/simulate', engine.ruleSimulate);
    r('POST', '/api/rules/(?<rid>\\d+)/run', engine.ruleRun);
    r('POST', '/api/rules/(?<rid>\\d+)/delete', engine.ruleDelete);
    r('GET', '/api/history', async () => ({ entries: (await engine.account()).index.journal(300) }));
    r('POST', '/api/history/(?<entry>\\d+)/undo', engine.undo);
    r('GET', '/api/report', async params => service.report(await engine.account(), Number(params.days || 30)));
    r('GET', '/api/settings', engine.settingsGet);
    r('POST', '/api/settings', engine.settingsSet);
    r('POST', '/api/storage/erase', engine.eraseAll);
    return engine;
  }

  /** Point d'entrée unique, appelé par core.js à la place de fetch(). */
  async request(method, path, query = {}, body = {}) {
    for (const [m, pattern, handler] of this.routes) {
      const match = path.match(pattern);
      if (m !== method || !match) continue;
      try {
        return structuredClone(await handler({ ...query, ...(match.groups || {}) }, body || {}));
      } catch (error) {
        if (isUserError(error)) throw error;
        console.error(`Erreur sur ${path}`, error);
        throw new Error('Erreur interne de l’application.');
      }
    }
    throw new Error('Ressource inconnue.');
  }

  account() { return this.app.account(); }
  startJob(kind, title, fn, account = null) { return { job: this.jobs.start(kind, title, account?.email || null, fn).toDict() }; }

  // -- Comptes et état -------------------------------------------------------------
  async state() {
    const accounts = [];
    for (const item of await this.app.listAccounts()) {
      accounts.push({ ...item, roles: item.demo ? Object.keys(auth.ROLES) : await auth.grantedRoles(item.email) });
    }
    const active = this.app.settings.get('active_account');
    let current = null;
    if (active && accounts.some(a => a.email === active)) {
      const account = await this.app.account(active);
      const token = account.demo ? null : await auth.tokenRecord(active);
      current = { email: active, demo: account.demo, roles: await account.roles(), last_sync: account.index.getMeta('last_sync'),
        indexed: account.index.count(), pending: account.index.pendingCount(), syncing: this.jobs.running(active, 'sync').length > 0,
        auth_expires: token?.expires_at || null, auth_expired: !account.demo && !(token && token.expires_at - 60 > Date.now() / 1000) };
    }
    const id = await auth.clientId();
    return { version: VERSION, standalone: true, accounts, active: current, remote_client: false,
      client: id ? { project: auth.clientIsBuiltIn() ? 'intégré à l’application' : 'saisi sur cet appareil', client: id.slice(0, 12) + '…' } : null,
      redirect_uri: auth.redirectUri(), origin: location.origin,
      roles: Object.fromEntries(Object.entries(auth.ROLES).map(([k, v]) => [k, { title: v.title, detail: v.detail, scope: v.scope }])),
      jobs: this.jobs.running().map(j => j.toDict()) };
  }

  async select(p, body) { await this.app.select(body.email); return { ok: true }; }
  async demo() { await this.app.openDemo(); return { ok: true }; }
  async oauthClient(p, body) { await auth.setClientId(body.client_id); return { client: true }; }
  async connect() { await auth.startAuth({ mode: 'connect' }); return { redirect: true }; }

  async authorize(p, body) {
    if (!(body.role in auth.ROLES)) throw new ServiceError('Autorisation inconnue.');
    const account = await this.account();
    if (account.demo) throw new ServiceError('Le compte de démonstration dispose déjà de toutes les autorisations simulées.');
    await auth.startAuth({ mode: 'authorize', email: account.email, role: body.role });
    return { redirect: true };
  }

  async renew() {
    const account = await this.account();
    if (account.demo) return { ok: true };
    await auth.startAuth({ mode: 'renew', email: account.email, silent: true });
    return { redirect: true };
  }

  async disconnect(p, body) {
    await this.app.forget(body.email, { purge: body.purge !== false, revoke: body.revoke !== false });
    return { ok: true };
  }

  // -- Synchronisation et tâches -----------------------------------------------------------
  async sync(p, body) {
    const account = await this.account();
    const running = this.jobs.running(account.email, 'sync');
    if (running.length) return { job: running[0].toDict() };
    if (!account.demo) await auth.accessToken(account.email, 'lecture'); // Erreur claire si la session a expiré
    return this.startJob('sync', 'Synchronisation', async job => {
      const stats = await service.sync(account, job, Boolean(body.full));
      account.invalidate();
      const rules = await service.runEnabledRules(account, job);
      if (rules.length) stats.rules = rules;
      job.update(1, 'Synchronisation terminée.');
      return stats;
    }, account);
  }

  job(params) {
    const job = this.jobs.get(params.job);
    if (!job) throw new ServiceError('Tâche introuvable.');
    return job.toDict();
  }
  jobCancel(params) { const job = this.jobs.get(params.job); if (job) job.cancelled = true; return { ok: true }; }

  // -- Vues ------------------------------------------------------------------------------
  async dashboard() { return service.dashboard(await this.account()); }

  filters(params) {
    const keys = ['q', 'gmail_q', 'category', 'status', 'box', 'label', 'domain', 'older_days', 'min_size_mb', 'newsletter', 'attachment', 'sort', 'dir', 'group'];
    const filters = Object.fromEntries(keys.filter(k => params[k]).map(k => [k, params[k]]));
    if (params.sender) filters.sender = params.sender;
    return filters;
  }
  async messages(params) { return service.listMessages(await this.account(), this.filters(params), params.page || 1, params.size || 50); }
  async messagesCount(p, body) { return { count: (await service.matchingIds(await this.account(), body.filter || {})).length }; }
  async message(params) { return service.messageView(await this.account(), params.mid); }
  async messageOpen(p, body) { return { ok: true, url: service.openInGmail(await this.account(), body.thread_id) }; }

  async action(p, body) {
    const account = await this.account();
    const kind = body.kind;
    let ids, origin;
    if (body.group) {
      ids = service.cleanupIds(account, body.group, body.exclude || []);
      origin = `Nettoyage : ${GROUPS[body.group][0]}`;
    } else if (body.filter !== undefined && body.filter !== null) {
      const exclude = new Set(body.exclude || []);
      ids = (await service.matchingIds(account, body.filter)).filter(id => !exclude.has(id));
      origin = 'Sélection par filtre';
    } else if (body.senders?.length) {
      const data = account.analysis();
      const senders = new Set(body.senders);
      const older = Number(body.older_days || 0);
      const limit = (Date.now() / 1000 - older * 86400) * 1000;
      ids = data.rows.filter(r => senders.has(r.sender_email) && !r.labels.includes(' SENT ') && (!older || r.internal_date < limit)
        && (body.include_protected || !data.protected.has(r.id))).map(r => r.id);
      origin = `Nettoyage de ${senders.size} expéditeur(s)`;
    } else {
      ids = body.ids || [];
      origin = 'Sélection manuelle';
    }
    if (body.dry_run) {
      const data = account.analysis();
      return { count: ids.length, size: ids.reduce((s, id) => s + (data.byId.get(id)?.size || 0), 0), protected: ids.filter(id => data.protected.has(id)).length };
    }
    if (!ids.length) throw new ServiceError('Aucun message concerné par cette opération.');
    if (body.expected !== undefined && body.expected !== null && Number(body.expected) !== ids.length) {
      throw new ServiceError(`Le nombre de messages a changé (${ids.length} au lieu de ${body.expected}). Vérifiez de nouveau l'aperçu.`);
    }
    const title = (service.ACTIONS[kind] || ['Opération'])[0];
    return this.startJob('action', `${title} (${ids.length} messages)`, job => service.execute(account, kind, ids, body.params || {}, job, origin), account);
  }

  async senderList(p, body) {
    const account = await this.account();
    await account.index.setSenderList(body.emails || [], body.list);
    account.invalidate();
    return { ok: true };
  }

  async unsubscribe(p, body) {
    const account = await this.account();
    const emails = body.emails || [];
    if (!emails.length) throw new ServiceError('Aucun expéditeur sélectionné.');
    return this.startJob('unsubscribe', `Désabonnement (${emails.length})`,
      async job => ({ results: await service.unsubscribeSenders(account, emails, body.cleanup || 'none', job) }), account);
  }

  async labelCreate(p, body) {
    const account = await this.account();
    await account.require('gestion');
    return { id: await service.labelId(account, { label_name: body.name }) };
  }

  async ruleSave(p, body) {
    const account = await this.account();
    const rule = body.rule || {};
    if (!(rule.name || '').trim()) throw new ServiceError('Nommez la règle.');
    service.rulePredicate(rule.conditions || {});
    const id = await account.index.saveRule(rule);
    account.invalidate();
    return { id };
  }

  async ruleSimulate(p, body) {
    const account = await this.account();
    const [matched, excluded] = service.simulateRule(account, body.rule || {});
    const data = account.analysis();
    return { count: matched.length, excluded, size: matched.reduce((s, r) => s + r.size, 0), rows: matched.slice(0, 100).map(r => service.present(r, data)) };
  }

  async ruleRun(params) {
    const account = await this.account();
    const rule = account.index.rules().find(r => r.id === Number(params.rid));
    if (!rule) throw new ServiceError('Règle introuvable.');
    return this.startJob('rule', `Règle « ${rule.name} »`, job => service.runRule(account, rule, job), account);
  }

  async ruleDelete(params) {
    const account = await this.account();
    await account.index.deleteRule(Number(params.rid));
    account.invalidate();
    return { ok: true };
  }

  async undo(params) {
    const account = await this.account();
    return this.startJob('undo', "Annulation d'une opération", job => service.undo(account, Number(params.entry), job), account);
  }

  async settingsGet() {
    let usage = '';
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate?.usage) usage = ` — environ ${(estimate.usage / 1048576).toFixed(1).replace('.', ',')} Mo utilisés`;
    } catch { /* estimation indisponible */ }
    return { settings: this.app.settings.all(), default_protection: DEFAULT_PROTECTION, data_dir: `Stockage local de ce navigateur${usage}` };
  }

  async settingsSet(p, body) {
    const allowed = ['protection', 'thresholds', 'protect_attachments', 'protect_correspondents', 'load_remote_images', 'auto_sync_minutes'];
    const values = Object.fromEntries(Object.entries(body.settings || {}).filter(([k]) => allowed.includes(k)));
    return { settings: await this.app.settings.update(values) };
  }

  /** Efface toutes les données locales de l'application sur cet appareil (sans toucher à Gmail). */
  async eraseAll() {
    for (const account of await this.app.listAccounts()) await this.app.forget(account.email, { purge: true, revoke: !account.demo });
    return { ok: true };
  }
}
