// The user's own folders and auto-filing rules, shared by every screen that
// shows them. Kept per vault (yours, or a family member's you are looking at).
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import {
  addRule,
  createFolder,
  deleteFolder,
  deleteRule,
  listFolders,
  listRules,
  renameFolder,
  type FilingRule,
  type UserFolder,
} from './api';
import { useVault } from './vault';

type Entry = { folders: UserFolder[]; rules: FilingRule[]; loaded: boolean };
const EMPTY: Entry = { folders: [], rules: [], loaded: false };
let byVault = new Map<string, Entry>();
const listeners = new Set<() => void>();
const loading = new Map<string, Promise<void>>();

const emit = () => listeners.forEach((fn) => fn());
const get = (key: string) => byVault.get(key) ?? EMPTY;
const set = (key: string, change: Partial<Entry>) => {
  byVault.set(key, { ...get(key), ...change, loaded: true });
  emit();
};

/** Forget every folder list (on sign-out or a different account). */
export function forgetUserFolders() {
  byVault = new Map();
  loading.clear();
  emit();
}

function load(key: string) {
  if (!loading.has(key)) {
    const p = Promise.all([listFolders(), listRules().catch(() => [] as FilingRule[])])
      .then(([folders, rules]) => set(key, { folders, rules }))
      .catch(() => {})
      .finally(() => loading.delete(key));
    loading.set(key, p);
  }
  return loading.get(key)!;
}

export function useUserFolders() {
  const vault = useVault();
  const key = vault?.owner_id ?? '';
  const subscribe = useCallback((fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  const snap = () => get(key);
  const entry = useSyncExternalStore(subscribe, snap, snap);

  useEffect(() => {
    if (!get(key).loaded) load(key);
  }, [key]);

  return {
    folders: entry.folders,
    rules: entry.rules,
    reload: () => {
      loading.delete(key);
      return load(key);
    },
    create: async (name: string) => {
      const f = await createFolder(name);
      set(key, { folders: [...get(key).folders, f] });
      return f;
    },
    rename: async (id: string, name: string) => {
      const f = await renameFolder(id, name);
      set(key, { folders: get(key).folders.map((x) => (x.id === id ? f : x)) });
      return f;
    },
    remove: async (id: string) => {
      await deleteFolder(id);
      set(key, { folders: get(key).folders.filter((x) => x.id !== id), rules: get(key).rules.filter((r) => r.folder_id !== id) });
    },
    addRule: async (folderId: string, what: string) => {
      const r = await addRule(folderId, what);
      set(key, { rules: [...get(key).rules, r] });
      return r;
    },
    removeRule: async (id: string) => {
      await deleteRule(id);
      set(key, { rules: get(key).rules.filter((r) => r.id !== id) });
    },
  };
}
