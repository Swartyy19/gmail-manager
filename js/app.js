// Coquille de l'application : navigation, compte actif, synchronisation, signal de vie.
import { h, clear, icon, api, toast, handleError, trackJob, ago, num, menu, isTracked, isStandalone } from './core.js';
import * as dashboard from './pages/dashboard.js';
import * as emails from './pages/emails.js';
import * as senders from './pages/senders.js';
import * as subscriptions from './pages/subscriptions.js';
import * as cleanup from './pages/cleanup.js';
import * as rules from './pages/rules.js';
import * as historyPage from './pages/history.js';
import * as accounts from './pages/accounts.js';
import * as settings from './pages/settings.js';
import * as welcome from './pages/welcome.js';

const ROUTES = {
  'tableau-de-bord': { page: dashboard, title: 'Tableau de bord', icon: 'dashboard', group: 'Analyse' },
  emails: { page: emails, title: 'E-mails', icon: 'mail', group: 'Analyse' },
  expediteurs: { page: senders, title: 'Expéditeurs', icon: 'users', group: 'Analyse' },
  abonnements: { page: subscriptions, title: 'Abonnements', icon: 'newspaper', group: 'Actions' },
  nettoyage: { page: cleanup, title: 'Nettoyage intelligent', icon: 'sparkles', group: 'Actions' },
  regles: { page: rules, title: 'Règles et filtres', icon: 'zap', group: 'Actions' },
  historique: { page: historyPage, title: 'Historique et bilans', icon: 'history', group: 'Suivi' },
  comptes: { page: accounts, title: 'Comptes', icon: 'user', group: 'Suivi' },
  parametres: { page: settings, title: 'Paramètres', icon: 'sliders', group: 'Suivi' },
};

export const app = {
  state: null,
  route: 'tableau-de-bord',
  params: {},
  syncJob: null,
  navigate(route, params = {}) {
    const qs = new URLSearchParams(params).toString();
    location.hash = `#/${route}${qs ? '?' + qs : ''}`;
  },
  async refreshState() {
    this.state = await api('/api/state');
    renderShell();
    return this.state;
  },
  rerender() { renderPage(); },
  hasRole(role) { return this.state?.active?.roles?.includes(role); },
  async startSync(full = false) {
    if (!this.state?.active) return;
    try {
      const { job } = await api('/api/sync', { method: 'POST', body: { full } });
      watchSync(job);
    } catch (error) { handleError(error); }
  },
};

function watchSync(job) {
  if (isTracked(job.id)) return;
  app.syncJob = job;
  renderTopbar();
  trackJob(job, {
    onDone: result => {
      const parts = [];
      if (result?.fetched) parts.push(`${num(result.fetched)} message(s) indexé(s)`);
      if (result?.changed) parts.push(`${num(result.changed)} mis à jour`);
      toast(`Synchronisation terminée${parts.length ? ' — ' + parts.join(', ') : ''}.`);
    },
  }).then(async result => {
    app.syncJob = null;
    const hadData = (app.state?.active?.indexed || 0) > 0;
    await app.refreshState().catch(() => {});
    // On ne réaffiche pas automatiquement une page de travail (sélection en cours, filtres…).
    if (!hadData || app.route === 'tableau-de-bord') renderPage();
    else if (result?.status === 'done' && (result.result?.fetched || result.result?.changed)) {
      toast('De nouvelles données sont disponibles.', 'info', 7000, { label: 'Actualiser', onClick: renderPage });
    }
  });
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [route, qs] = raw.split('?');
  app.route = ROUTES[route] ? route : 'tableau-de-bord';
  app.params = Object.fromEntries(new URLSearchParams(qs || ''));
}

function renderBanner() {
  const banner = document.getElementById('banner');
  const active = app.state?.active;
  if (active?.demo) {
    clear(banner, h('div', { class: 'demo-banner' }, icon('flask'),
      'Mode démonstration — boîte fictive. Aucune action n’atteint un vrai compte Gmail.'));
  } else if (isStandalone && active?.auth_expired) {
    // Version autonome : le jeton Google dure environ 1 h ; son renouvellement passe par la page Google.
    clear(banner, h('div', { class: 'demo-banner auth-banner' }, icon('key'),
      h('span', { class: 'grow' }, 'Session Google expirée : les données locales restent consultables.'),
      h('button', { class: 'btn sm primary', onclick: async e => {
        e.currentTarget.disabled = true;
        try { await api('/api/accounts/renew', { method: 'POST' }); } catch (error) { handleError(error); e.currentTarget.disabled = false; }
      } }, 'Renouveler')));
  } else clear(banner);
}

// Sur téléphone, la barre latérale devient une barre d'onglets en bas de l'écran : quatre rubriques
// principales et un bouton « Plus » pour les autres (voir app.css, @media max-width: 640px).
const PRIMARY = ['tableau-de-bord', 'emails', 'expediteurs', 'nettoyage'];
const SHORT = { 'tableau-de-bord': 'Accueil', nettoyage: 'Nettoyage' };

function renderSidebar() {
  const groups = {};
  for (const [key, route] of Object.entries(ROUTES)) (groups[route.group] ||= []).push([key, route]);
  const nav = h('nav', { class: 'nav', 'aria-label': 'Navigation principale' });
  for (const [group, items] of Object.entries(groups)) {
    nav.append(h('div', { class: 'nav-label' }, group));
    for (const [key, route] of items) {
      nav.append(h('a', { href: `#/${key}`, class: `${app.route === key ? 'active' : ''} ${PRIMARY.includes(key) ? 'primary' : 'secondary'}`,
        title: route.title, 'aria-current': app.route === key ? 'page' : null },
      icon(route.icon), h('span', { class: 'long' }, route.title), h('span', { class: 'short' }, SHORT[key] || route.title)));
    }
  }
  const others = Object.entries(ROUTES).filter(([key]) => !PRIMARY.includes(key));
  const moreActive = others.some(([key]) => key === app.route);
  nav.append(h('button', { class: `nav-more ${moreActive ? 'active' : ''}`, 'aria-label': 'Autres rubriques',
    onclick: e => { e.stopPropagation(); menu(e.currentTarget, others.map(([key, route]) => ({ text: route.title, icon: route.icon, onClick: () => app.navigate(key) }))); } },
  icon('menu'), h('span', { class: 'short' }, 'Plus')));
  clear(document.getElementById('sidebar'),
    h('div', { class: 'brand' }, h('img', { src: 'img/icon.svg', alt: '' }),
      h('div', null, h('b', null, 'Gmail Manager'), h('span', null, `Version ${app.state?.version || '2.0'}`))),
    nav,
    h('div', { class: 'sidebar-foot' },
      h('div', { class: 'privacy' }, icon('shieldCheck'), h('span', null, isStandalone ? 'Traitement 100 % sur cet appareil. API Gmail officielle, OAuth, aucune suppression définitive.' : 'Traitement 100 % local. API Gmail officielle, OAuth, aucune suppression définitive.'))));
}

function renderTopbar() {
  const route = ROUTES[app.route];
  const active = app.state?.active;
  const syncing = Boolean(app.syncJob) || active?.syncing;
  const chip = active ? h('button', { class: 'sync-chip', style: { cursor: 'pointer' }, title: 'Synchroniser maintenant',
    onclick: () => app.startSync() },
  h('span', { class: `dot ${syncing ? 'busy' : active.pending ? 'warn' : ''}` }),
  h('span', null, syncing ? 'Synchronisation…' : active.last_sync ? `Synchronisé ${ago(active.last_sync)}` : 'Jamais synchronisé'),
  icon('refresh', syncing ? 'spin' : '')) : null;
  if (chip && syncing) chip.querySelector('svg').style.animation = 'spin 1s linear infinite';
  const accountBtn = h('button', { class: 'account-btn', onclick: e => accountMenu(e.currentTarget) },
    h('span', { class: 'avatar sm' }, active ? (active.demo ? 'D' : active.email[0]) : '?'),
    h('span', { class: 'email' }, active ? (active.demo ? 'Démonstration' : active.email) : 'Aucun compte'),
    icon('chevronDown'));
  const showTitle = app.state?.active || ['comptes', 'parametres'].includes(app.route);
  clear(document.getElementById('topbar'),
    h('div', { class: 'grow' }, h('h1', null, showTitle ? route.title : 'Bienvenue'),
      h('div', { class: 'subtitle' }, active ? `${num(active.indexed)} messages indexés` +
        (active.pending ? ` · ${num(active.pending)} en attente d’indexation` : '') : 'Gestion intelligente de vos boîtes Gmail')),
    chip, accountBtn);
}

function accountMenu(anchor) {
  const items = [{ label: 'Comptes' }];
  for (const account of app.state?.accounts || []) {
    items.push({ text: account.demo ? 'Démonstration (fictive)' : account.email, icon: account.email === app.state?.active?.email ? 'check' : 'user',
      onClick: async () => {
        try { await api('/api/accounts/select', { method: 'POST', body: { email: account.email } });
          await app.refreshState(); renderPage(); autoSync(); } catch (e) { handleError(e); }
      } });
  }
  items.push('-', { text: 'Gérer les comptes', icon: 'sliders', onClick: () => app.navigate('comptes') });
  menu(anchor, items);
}

function renderShell() {
  renderBanner();
  renderSidebar();
  renderTopbar();
}

let renderToken = 0;
async function renderPage() {
  const token = ++renderToken;
  const content = document.getElementById('content');
  const route = ROUTES[app.route];
  const needsAccount = !['comptes', 'parametres'].includes(app.route);
  const page = needsAccount && !app.state?.active ? welcome : route.page;
  const container = h('div', { class: 'page' });
  clear(content, container);
  content.scrollTop = 0;
  try {
    await page.render(container, app, () => token === renderToken);
  } catch (error) {
    if (token !== renderToken) return;
    clear(container, h('div', { class: 'notice bad' }, icon('alert'), h('div', null, h('b', null, 'Affichage impossible. '), error.message)));
  }
}

function autoSync() {
  const active = app.state?.active;
  if (!active || active.syncing || app.syncJob || active.auth_expired) return;
  const minutes = 10;
  if (!active.last_sync || Date.now() / 1000 - active.last_sync > minutes * 60 || active.pending) app.startSync();
}

window.addEventListener('hashchange', () => { parseHash(); renderSidebar(); renderTopbar(); renderPage(); });
document.addEventListener('gm:job-finished', e => {
  if (['action', 'unsubscribe', 'rule', 'undo'].includes(e.detail.kind)) app.refreshState().catch(() => {});
});

async function start() {
  parseHash();
  // Signal de vie démarré en premier : l'application reste ouverte même si le premier chargement échoue,
  // pour que le message d'erreur reste lisible.
  if (!isStandalone) {
    setInterval(() => api('/api/heartbeat', { method: 'POST' }).catch(() => {}), 10000);
    api('/api/heartbeat', { method: 'POST' }).catch(() => {});
  }
  try {
    await app.refreshState();
  } catch (error) {
    clear(document.getElementById('content'), h('div', { class: 'page' }, h('div', { class: 'notice bad' }, icon('alert'), error.message)));
    return;
  }
  renderPage();
  // Reprise du suivi d'une synchronisation déjà en cours.
  const running = (app.state.jobs || []).find(j => j.kind === 'sync' && j.account === app.state.active?.email);
  if (running) watchSync(running); else autoSync();
  setInterval(() => { app.refreshState().then(autoSync).catch(() => {}); }, 60000);
}

start();
