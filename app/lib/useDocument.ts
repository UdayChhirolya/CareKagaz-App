import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { getDocument, isOffline, type DocumentSummary, type StoredDocument } from './api';
import { documentCache } from './docCache';
import { rememberViewed } from './history';
import { useAppData } from './store';

const cache = documentCache;
// Details of documents opened before are kept on the device, so they open
// with no internet too.
const key = (id: string) => `carekagaz.doc.${id}`;

function rememberDocument(d: StoredDocument) {
  cache.set(d.id, d);
  AsyncStorage.setItem(key(d.id), JSON.stringify(d)).catch(() => {});
}

async function savedCopy(id: string): Promise<StoredDocument | null> {
  try {
    const raw = await AsyncStorage.getItem(key(id));
    return raw ? (JSON.parse(raw) as StoredDocument) : null;
  } catch {
    return null;
  }
}

/** What the list already knows, shaped as a full document (no read text). */
function fromSummary(s: DocumentSummary): StoredDocument {
  return { ...s, person_name: null, summary: '', lab_values: [], medicines: [], full_text: '' };
}

/** One paper with all its details. Re-reads whenever the screen comes back into view. */
export function useDocument(id: string | undefined) {
  const { documents } = useAppData();
  const [doc, setDoc] = useState<StoredDocument | null>(() => (id ? (cache.get(id) ?? null) : null));
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const reload = useCallback(async () => {
    if (!id) return;
    try {
      const d = await getDocument(id);
      rememberDocument(d);
      rememberViewed(d);
      setDoc(d);
      setError(null);
      setOffline(false);
    } catch (e) {
      if (isOffline(e)) {
        const kept = cache.get(id) ?? (await savedCopy(id)) ?? (() => {
          const s = documents.find((x) => x.id === id);
          return s ? fromSummary(s) : null;
        })();
        if (kept) {
          setDoc(kept);
          setOffline(true);
          setError(null);
          return;
        }
      }
      setError(e instanceof Error ? e.message : 'Could not open this document.');
    }
  }, [id, documents]);

  useFocusEffect(
    useCallback(() => {
      if (id && cache.has(id)) setDoc(cache.get(id)!);
      reload();
    }, [id]), // eslint-disable-line react-hooks/exhaustive-deps
  );

  const update = useCallback((d: StoredDocument) => {
    rememberDocument(d);
    setDoc(d);
  }, []);

  return { doc, error, offline, reload, update };
}
