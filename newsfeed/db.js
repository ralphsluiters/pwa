// Thin IndexedDB wrapper. DB_VERSION is also the schema version used for migrations.
const DB_NAME = 'newsfeed';
const DB_VERSION = 1;
let dbp;

export function open() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = (e) => {
        const d = r.result;
        if (e.oldVersion < 1) {
          d.createObjectStore('groups', { keyPath: 'id' });
          d.createObjectStore('feeds', { keyPath: 'id' });
          d.createObjectStore('articles', { keyPath: 'id' }).createIndex('feedId', 'feedId');
          d.createObjectStore('content', { keyPath: 'id' });
          d.createObjectStore('meta');
        }
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbp;
}

const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
const done = (tx) => new Promise((res, rej) => {
  tx.oncomplete = () => res();
  tx.onerror = () => rej(tx.error);
  tx.onabort = () => rej(tx.error || new Error('Transaktion abgebrochen'));
});

export async function getAll(store) {
  const d = await open();
  return wrap(d.transaction(store).objectStore(store).getAll());
}

export async function get(store, key) {
  const d = await open();
  return wrap(d.transaction(store).objectStore(store).get(key));
}

export async function putMany(store, items) {
  if (!items.length) return;
  const d = await open();
  const tx = d.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  items.forEach((i) => os.put(i));
  await done(tx);
}

export async function deleteMany(store, keys) {
  if (!keys.length) return;
  const d = await open();
  const tx = d.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  keys.forEach((k) => os.delete(k));
  await done(tx);
}

export async function clearStores(stores) {
  const d = await open();
  const tx = d.transaction(stores, 'readwrite');
  stores.forEach((s) => tx.objectStore(s).clear());
  await done(tx);
}

export async function getMeta(key) {
  const d = await open();
  return wrap(d.transaction('meta').objectStore('meta').get(key));
}

export async function setMeta(key, value) {
  const d = await open();
  const tx = d.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(value, key);
  await done(tx);
}

export async function eachContent(cb) {
  const d = await open();
  await new Promise((res, rej) => {
    const req = d.transaction('content').objectStore('content').openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return res();
      cb(c.value);
      c.continue();
    };
    req.onerror = () => rej(req.error);
  });
}
