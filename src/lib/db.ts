import type { Asset, ExportItem, Project, ProjectMeta } from './types';

const DB_NAME = 'editit-db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      if (!db.objectStoreNames.contains('exports')) db.createObjectStore('exports', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('exportBlobs')) db.createObjectStore('exportBlobs');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
  return dbPromise;
}

function reqWrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(t: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error ?? new Error('IndexedDB transaction failed'));
    t.onabort = () => reject(t.error ?? new Error('IndexedDB transaction aborted'));
  });
}

// ---------- projects ----------

export async function putProject(p: Project): Promise<void> {
  const db = await openDB();
  const t = db.transaction('projects', 'readwrite');
  t.objectStore('projects').put(p);
  await txDone(t);
}

export async function getProject(id: string): Promise<Project | undefined> {
  const db = await openDB();
  return reqWrap(db.transaction('projects', 'readonly').objectStore('projects').get(id));
}

export async function getAllProjectIds(): Promise<string[]> {
  const db = await openDB();
  const rows = await reqWrap(db.transaction('projects', 'readonly').objectStore('projects').getAllKeys());
  return rows as string[];
}

// ---------- meta ----------

export async function putMeta(meta: ProjectMeta): Promise<void> {
  const db = await openDB();
  const t = db.transaction('meta', 'readwrite');
  t.objectStore('meta').put(meta);
  await txDone(t);
}

export async function getMetas(): Promise<ProjectMeta[]> {
  const db = await openDB();
  const all = await reqWrap(db.transaction('meta', 'readonly').objectStore('meta').getAll() as IDBRequest<ProjectMeta[]>);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id: string, keepAssetIds: Set<string>): Promise<void> {
  const db = await openDB();
  const t = db.transaction(['projects', 'meta', 'assets', 'blobs'], 'readwrite');
  t.objectStore('projects').delete(id);
  t.objectStore('meta').delete(id);
  const assets = t.objectStore('assets');
  const blobs = t.objectStore('blobs');
  const req = assets.getAll();
  req.onsuccess = () => {
    for (const a of req.result as Asset[]) {
      if (!keepAssetIds.has(a.id)) {
        assets.delete(a.id);
        blobs.delete(a.id);
      }
    }
  };
  await txDone(t);
}

// ---------- assets ----------

export async function putAsset(a: Asset): Promise<void> {
  const db = await openDB();
  const t = db.transaction('assets', 'readwrite');
  t.objectStore('assets').put(a);
  await txDone(t);
}

export async function getAsset(id: string): Promise<Asset | undefined> {
  const db = await openDB();
  return reqWrap(db.transaction('assets', 'readonly').objectStore('assets').get(id));
}

export async function getAssets(ids: string[]): Promise<Asset[]> {
  if (ids.length === 0) return [];
  const db = await openDB();
  const t = db.transaction('assets', 'readonly');
  const store = t.objectStore('assets');
  const out = await Promise.all(ids.map((id) => reqWrap(store.get(id) as IDBRequest<Asset | undefined>)));
  await txDone(t);
  return out.filter((a): a is Asset => !!a);
}

/** every asset in the library, newest first */
export async function getAllAssets(): Promise<Asset[]> {
  const db = await openDB();
  const all = await reqWrap(db.transaction('assets', 'readonly').objectStore('assets').getAll() as IDBRequest<Asset[]>);
  return (all ?? []).sort((a, b) => b.createdAt - a.createdAt);
}

export async function putBlob(id: string, blob: Blob): Promise<void> {
  const db = await openDB();
  const t = db.transaction('blobs', 'readwrite');
  t.objectStore('blobs').put(blob, id);
  await txDone(t);
}

export async function getBlob(id: string): Promise<Blob | undefined> {
  const db = await openDB();
  return reqWrap(db.transaction('blobs', 'readonly').objectStore('blobs').get(id));
}

// ---------- exports ----------

export async function putExport(item: ExportItem, blob: Blob): Promise<void> {
  const db = await openDB();
  const t = db.transaction(['exports', 'exportBlobs'], 'readwrite');
  t.objectStore('exports').put(item);
  t.objectStore('exportBlobs').put(blob, item.id);
  await txDone(t);
}

export async function getAllExports(): Promise<ExportItem[]> {
  const db = await openDB();
  const all = await reqWrap(
    db.transaction('exports', 'readonly').objectStore('exports').getAll() as IDBRequest<ExportItem[]>
  );
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getExportBlob(id: string): Promise<Blob | undefined> {
  const db = await openDB();
  return reqWrap(db.transaction('exportBlobs', 'readonly').objectStore('exportBlobs').get(id));
}

export async function deleteExport(id: string): Promise<void> {
  const db = await openDB();
  const t = db.transaction(['exports', 'exportBlobs'], 'readwrite');
  t.objectStore('exports').delete(id);
  t.objectStore('exportBlobs').delete(id);
  await txDone(t);
}