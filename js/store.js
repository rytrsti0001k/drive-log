// Drive records kept on the phone (IndexedDB). Nothing is sent anywhere.

const DB_NAME = 'drive-log';
const STORE = 'drives';
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const s = t.objectStore(STORE);
    const out = fn(s);
    t.oncomplete = () => resolve(out && 'result' in out ? out.result : undefined);
    t.onerror = () => reject(t.error);
  });
}

export const putDrive = (drive) => tx('readwrite', (s) => s.put(drive));
export const getDrive = (id) => tx('readonly', (s) => s.get(id));
export const deleteDrive = (id) => tx('readwrite', (s) => s.delete(id));
export async function allDrives() {
  const list = (await tx('readonly', (s) => s.getAll())) || [];
  return list.sort((a, b) => b.startedAt - a.startedAt);
}

// Ask the browser not to evict our data under storage pressure.
export function requestPersistence() {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
