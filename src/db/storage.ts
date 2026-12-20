import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ProjectFolder, ReimbursementItem } from '../types';

export const DEFAULT_PROJECT_ID = 'default-project';
export const DEFAULT_PROJECT_NAME = '默认项目';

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

/**
 * Load all items, automatically migrating any legacy items without `projectId`
 * into `DEFAULT_PROJECT_ID` with zero data loss.
 */
export async function getAllItems(): Promise<ReimbursementItem[]> {
  const db = await getDb();
  const list = await db.getAll('items');
  let needsPersist = false;
  const normalized = list.map((item) => {
    if (!item.projectId) {
      needsPersist = true;
      return { ...item, projectId: DEFAULT_PROJECT_ID };
    }
    return item;
  });
  if (needsPersist) {
    const tx = db.transaction('items', 'readwrite');
    for (const item of normalized) {
      await tx.store.put(item);
    }
    await tx.done;
  }
  return normalized.sort((a, b) => b.createdAt - a.createdAt || b.sortOrder - a.sortOrder);
}

export async function saveItem(item: ReimbursementItem): Promise<void> {
  const db = await getDb();
  await db.put('items', {
    ...item,
    projectId: item.projectId || DEFAULT_PROJECT_ID,
  });
}

export async function deleteItem(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('items', id);
}

export async function clearProjectApplicantItems(
  projectId: string,
  applicant: string
): Promise<void> {
  const db = await getDb();
  const all = await getAllItems();
  const tx = db.transaction('items', 'readwrite');
  for (const item of all) {
    if (item.projectId === projectId && item.applicant === applicant) {
      await tx.store.delete(item.id);
    }
  }
  await tx.done;
}

export async function clearProjectItems(projectId: string): Promise<void> {
  const db = await getDb();
  const all = await getAllItems();
  const tx = db.transaction('items', 'readwrite');
  for (const item of all) {
    if (item.projectId === projectId) {
      await tx.store.delete(item.id);
    }
  }
  await tx.done;
}

export async function getProjects(): Promise<ProjectFolder[]> {
  const db = await getDb();
  const rec = await db.get('meta', 'projects');
  if (Array.isArray(rec?.value) && rec.value.length > 0) {
    const valid = rec.value.filter(
      (p): p is ProjectFolder =>
        Boolean(p && typeof p === 'object' && typeof (p as ProjectFolder).id === 'string' && typeof (p as ProjectFolder).name === 'string')
    );
    if (valid.length > 0) return valid;
  }
  const initial: ProjectFolder[] = [
    { id: DEFAULT_PROJECT_ID, name: DEFAULT_PROJECT_NAME, createdAt: Date.now() },
  ];
  await db.put('meta', { key: 'projects', value: initial });
  return initial;
}

export async function saveProjects(projects: ProjectFolder[]): Promise<void> {
  const db = await getDb();
  await db.put('meta', { key: 'projects', value: projects });
}

export async function getCurrentProjectId(): Promise<string> {
  const db = await getDb();
  const rec = await db.get('meta', 'currentProjectId');
  const projects = await getProjects();
  if (typeof rec?.value === 'string' && projects.some((p) => p.id === rec.value)) {
    return rec.value;
  }
  const fallback = projects[0]?.id ?? DEFAULT_PROJECT_ID;
  await db.put('meta', { key: 'currentProjectId', value: fallback });
  return fallback;
}

export async function setCurrentProjectId(projectId: string): Promise<void> {
  const db = await getDb();
  await db.put('meta', { key: 'currentProjectId', value: projectId });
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
    ? rec.value.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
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
