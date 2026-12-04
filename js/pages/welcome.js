// Écran d'accueil lorsqu'aucun compte n'est sélectionné.
import { h, clear, icon, api, handleError, isStandalone } from '../core.js';

export async function render(root, app) {
  const card = (iconName, title, text, button) => h('div', { class: 'card', style: { padding: '26px' } },
    h('div', { class: 'clean-card' }, h('div', { class: 'ico' }, icon(iconName)), h('h3', null, title), h('p', null, text), button));
  clear(root,
    h('div', { style: { textAlign: 'center', padding: '36px 0 30px' } },
      h('img', { src: 'img/icon.svg', alt: '', style: { width: '76px', height: '76px', filter: 'drop-shadow(0 18px 40px rgba(111,92,255,.55))' } }),
      h('h2', { style: { font: '600 32px/1.15 var(--font-display)', letterSpacing: '-0.03em', margin: '22px 0 10px' } },
        'Reprenez le contrôle de votre boîte Gmail'),
      h('p', { class: 'muted', style: { maxWidth: '640px', margin: '0 auto', fontSize: '15px' } },
        'Analysez vos e-mails, identifiez les expéditeurs envahissants, désabonnez-vous en sécurité et nettoyez des milliers de messages en quelques clics — avec des règles locales, explicables et gratuites.')),
    h('div', { class: 'grid halves', style: { maxWidth: '900px', margin: '0 auto' } },
      card('mail', 'Connecter mon compte Gmail',
        'Connexion OAuth officielle de Google. Votre mot de passe n’est jamais demandé. Lecture seule au départ : les autorisations de modification sont demandées séparément.',
        h('button', { class: 'btn primary', onclick: () => app.navigate('comptes') }, icon('key'), 'Configurer la connexion')),
      card('flask', 'Explorer la démonstration',
        'Une boîte entièrement fictive (≈ 2 900 messages) pour découvrir toutes les fonctions sans risque. Aucune donnée réelle, aucune requête vers Gmail.',
        h('button', { class: 'btn', onclick: async e => {
          e.currentTarget.disabled = true;
          try { await api('/api/accounts/demo', { method: 'POST' }); await app.refreshState(); app.rerender(); app.startSync(); }
          catch (error) { handleError(error); }
        } }, icon('play'), 'Ouvrir la démonstration'))),
    h('div', { class: 'grid three', style: { maxWidth: '900px', margin: '26px auto 0' } },
      ...[['shieldCheck', 'Données locales', isStandalone ? 'Index gardé sur cet appareil, aucun serveur intermédiaire.' : 'Index chiffré par Windows, aucun envoi à un service tiers.'],
        ['undo', 'Réversible', 'Corbeille et archivage annulables depuis l’historique. Jamais d’effacement définitif.'],
        ['eye', 'Vérifiable', 'Chaque recommandation est expliquée et prévisualisée avant action.']]
        .map(([i, t, d]) => h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '12px' } },
          h('div', { class: 'avatar', style: { background: 'var(--surface-2)', color: 'var(--accent)' } }, icon(i)),
          h('div', null, h('b', null, t), h('div', { class: 'muted', style: { fontSize: '12.5px' } }, d))))));
}
