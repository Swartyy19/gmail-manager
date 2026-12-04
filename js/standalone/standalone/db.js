// Accès minimal à IndexedDB (stockage local du navigateur, propre à ce site et à cet appareil).
// Aucune donnée ne quitte l'appareil par ce module.

const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const done = tx => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('Transaction annulée'));
});

/** Ouvre (ou crée) une base. stores : { nom: { keyPath, autoIncrement } } */
export function openDb(name, stores, version = 1) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name, version);
    open.onupgradeneeded = () => {
      const db = open.result;
      for (const [store, options] of Object.entries(stores)) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, options);
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('Base locale bloquée : fermez les autres onglets de l’application.'));
  });
}

export function deleteDb(name) {
  return new Promise(resolve => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
}

export async function getAll(db, store) {
  return req(db.transaction(store).objectStore(store).getAll());
}

export async function get(db, store, key) {
  return req(db.transaction(store).objectStore(store).get(key));
}

/** Écrit plusieurs valeurs en une transaction. Retourne les clés (utile pour autoIncrement). */
export async function putMany(db, store, values) {
  if (!values.length) return [];
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  const keys = values.map(v => req(os.put(v)));
  await done(tx);
  return Promise.all(keys);
}

export async function put(db, store, value) { return (await putMany(db, store, [value]))[0]; }

export async function deleteMany(db, store, keys) {
  if (!keys.length) return;
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const key of keys) os.delete(key);
  await done(tx);
}

export async function clearStore(db, store) {
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).clear();
  await done(tx);
}

// -- Petit magasin clé/valeur global (réglages, comptes, jetons, démonstration) --------------
let kvDb = null;
async function kv() {
  kvDb = kvDb || await openDb('gm2-app', { kv: {} });
  return kvDb;
}
export const kvGet = async (key, fallback = null) => (await get(await kv(), 'kv', key)) ?? fallback;
export async function kvSet(key, value) {
  const db = await kv();
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put(value, key);
  await done(tx);
}
export async function kvDelete(key) {
  const db = await kv();
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').delete(key);
  await done(tx);
}
