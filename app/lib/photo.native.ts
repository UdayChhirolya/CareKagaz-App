// Phone: your uploaded profile photo is kept as a file on the phone, so it
// shows instantly and with no internet.
import { File, Paths } from 'expo-file-system';

import { API_URL, authHeaders } from './api';

const file = (uid: string) => new File(Paths.document, `profile-${uid}.jpg`);
// The same path is reused, so add the time it was saved to beat image caches.
const uriOf = (f: File) => `${f.uri}?v=${f.modificationTime ?? Date.now()}`;

export async function localPhoto(uid: string): Promise<string | null> {
  try {
    const f = file(uid);
    return f.exists && f.size > 0 ? uriOf(f) : null;
  } catch {
    return null;
  }
}

/** Fetch your uploaded photo and keep a copy. Null when you have none. Throws when offline. */
export async function syncPhoto(uid: string): Promise<string | null> {
  const res = await fetch(`${API_URL}/me/photo`, { headers: await authHeaders() });
  if (res.status === 404) {
    await clearPhoto(uid);
    return null;
  }
  if (!res.ok) throw new Error('photo');
  const bytes = new Uint8Array(await res.arrayBuffer());
  const f = file(uid);
  if (f.exists) f.delete();
  f.create();
  f.write(bytes);
  return uriOf(f);
}

export async function clearPhoto(uid: string): Promise<void> {
  try {
    const f = file(uid);
    if (f.exists) f.delete();
  } catch {
    // nothing to clear
  }
}
