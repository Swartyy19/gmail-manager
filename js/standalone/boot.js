// Démarrage de la version autonome (iPhone) : termine une éventuelle connexion Google, installe le moteur local,
// puis charge l'interface habituelle, qui s'adresse au moteur au lieu du serveur du PC.
import * as auth from './auth.js';
import { Engine } from './engine.js';

let flash = null;
try {
  flash = await auth.handleRedirect();
} catch (error) {
  flash = { kind: 'bad', message: error.message || 'Connexion Google interrompue.' };
}
globalThis.GM_ENGINE = await Engine.create();
// Demande au navigateur de ne pas effacer les données locales en cas de manque d'espace (si pris en charge).
navigator.storage?.persist?.().catch(() => {});
await import('../app.js');
if (flash) {
  const { toast } = await import('../core.js');
  toast(flash.message, flash.kind, 8000);
}
