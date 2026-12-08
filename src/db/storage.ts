import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ReimbursementItem } from '../types';

interface QuickReimburseDB extends DBSchema {
  items: {
    key: string;
    value: ReimbursementItem;
    indexes: { 'by-applicant': string };
  };
  meta: {
    key: string;
    value: {
      key: string;
      value: unknown;
    };
  };
}

const DB_NAME = 'quick-reimburse-db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<QuickReimburseDB>> | null = null;

function getDb(): Promise<IDBPDatabase<QuickReimburseDB>> {
  if (!dbPromise) {
    dbPromise = openDB<QuickReimburseDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('items')) {
          const store = db.createObjectStore('items', { keyPath: 'id' });
          store.createIndex('by-applicant', 'applicant');
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
}

export async function getAllItems(): Promise<ReimbursementItem[]> {
  const db = await getDb();
  const list = await db.getAll('items');
  return list.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
}

export async function getItemsByApplicant(applicant: string): Promise<ReimbursementItem[]> {
  const db = await getDb();
  const list = await db.getAllFromIndex('items', 'by-applicant', applicant);
  return list.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
}

export async function saveItem(item: ReimbursementItem): Promise<void> {
  const db = await getDb();
  await db.put('items', item);
}

export async function deleteItem(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('items', id);
}

export async function clearApplicantItems(applicant: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('items', 'readwrite');
  const index = tx.store.index('by-applicant');
  let cursor = await index.openCursor(applicant);
  while (cursor) {
    await cursor.delete();
    cursor = await cursor.continue();
  }
  await tx.done;
}

export async function getCurrentApplicant(): Promise<string> {
  const db = await getDb();
  const rec = await db.get('meta', 'currentApplicant');
  return typeof rec?.value === 'string' ? rec.value : '';
}

export async function setCurrentApplicant(name: string, rememberInList = false): Promise<void> {
  const db = await getDb();
  const trimmed = name.trim();
  await db.put('meta', { key: 'currentApplicant', value: trimmed });
  if (rememberInList && trimmed) {
    const list = await getSavedApplicants();
    if (!list.includes(trimmed)) {
      await db.put('meta', { key: 'applicants', value: [...list, trimmed] });
    }
  }
}

export async function getSavedApplicants(): Promise<string[]> {
  const db = await getDb();
  const rec = await db.get('meta', 'applicants');
  const fromMeta = Array.isArray(rec?.value)
    ? (rec.value.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))
    : [];
  const items = await db.getAll('items');
  const set = new Set<string>(fromMeta);
  for (const item of items) {
    if (item.applicant.trim()) {
      set.add(item.applicant.trim());
    }
  }
  return Array.from(set);
}

export async function removeSavedApplicant(name: string): Promise<void> {
  const db = await getDb();
  const list = await getSavedApplicants();
  const next = list.filter((x) => x !== name);
  await db.put('meta', { key: 'applicants', value: next });
}
