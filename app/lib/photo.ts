// Website: your uploaded profile photo is kept in this browser as a small
// data URI, so it shows instantly and with no internet.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { API_URL, authHeaders } from './api';

const key = (uid: string) => `carekagaz.photo.${uid}`;

export async function localPhoto(uid: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(key(uid));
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
  const blob = await res.blob();
  const uri = await new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(blob);
  });
  await AsyncStorage.setItem(key(uid), uri).catch(() => {});
  return uri;
}

export async function clearPhoto(uid: string): Promise<void> {
  await AsyncStorage.removeItem(key(uid)).catch(() => {});
}
