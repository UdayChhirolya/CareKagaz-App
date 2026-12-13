// Phone: a document added with no internet waits here (a copy of its files is
// kept on the phone) and is read and filed as soon as the internet is back.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';

import { extractDocument, isOffline, saveDocument, type Member, type PickedFile } from './api';
import { guessMemberId } from './documents';

// `owner`: the account that added it. Only that account's items are ever filed.
export type Queued = { id: string; owner?: string; added: string; files: PickedFile[]; tries?: number };
export const outboxSupported = true;

const KEY = 'carekagaz.outbox';
const root = () => new Directory(Paths.document, 'outbox');

export async function listOutbox(): Promise<Queued[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Queued[]) : [];
  } catch {
    return [];
  }
}

const write = (items: Queued[]) => AsyncStorage.setItem(KEY, JSON.stringify(items)).catch(() => {});

export async function addToOutbox(owner: string, files: PickedFile[]): Promise<void> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const dir = new Directory(root(), id);
  dir.create({ intermediates: true, idempotent: true });
  const kept = files.map((f, i) => {
    const name = `${i}-${f.name.replace(/[^A-Za-z0-9._-]+/g, '') || 'page'}`;
    const target = new File(dir, name);
    new File(f.uri).copy(target);
    return { uri: target.uri, name: f.name, mimeType: f.mimeType };
  });
  await write([...(await listOutbox()), { id, owner, added: new Date().toISOString(), files: kept }]);
}

function forget(id: string) {
  try {
    const d = new Directory(root(), id);
    if (d.exists) d.delete();
  } catch {
    // already gone
  }
}

let running: Promise<{ saved: number; left: number }> | null = null;

/** Read and file everything this account added. Stops quietly if the internet drops again.
 * Anything added by another account (or with no owner, from an older version) is
 * dropped, never filed here. */
export function flushOutbox(owner: string, members: Member[]): Promise<{ saved: number; left: number }> {
  if (!running) {
    running = (async () => {
      let saved = 0;
      const items = await listOutbox();
      const left: Queued[] = [];
      for (let i = 0; i < items.length; i++) {
        const q = items[i];
        if (q.owner !== owner) {
          forget(q.id);
          continue;
        }
        try {
          const doc = await extractDocument(q.files);
          // An exact copy of something already saved is simply dropped.
          if (!doc.duplicate_of) {
            const { duplicate_of: _dup, ...details } = doc;
            const member = guessMemberId(members, doc.person_name);
            if (member) await saveDocument(q.files, details, member);
          }
          forget(q.id);
          saved++;
        } catch (e) {
          const status = (e as { status?: number })?.status;
          if (isOffline(e) || status === 503 || status === 502) {
            left.push(...items.slice(i)); // try again later, in order
            break;
          }
          // A file the server can't read: give it three chances, then let it go.
          if ((q.tries ?? 0) < 2) left.push({ ...q, tries: (q.tries ?? 0) + 1 });
          else forget(q.id);
        }
      }
      // Anything added while this ran stays in the list too.
      const now = await listOutbox();
      const known = new Set(items.map((q) => q.id));
      await write([...left, ...now.filter((q) => !known.has(q.id))]);
      return { saved, left: left.length };
    })().finally(() => {
      running = null;
    });
  }
  return running;
}

/** Signing out: drop anything still waiting, so it can't go to another account. */
export async function clearOutbox(): Promise<void> {
  try {
    const d = root();
    if (d.exists) d.delete();
  } catch {
    // nothing to clear
  }
  await AsyncStorage.removeItem(KEY).catch(() => {});
}
