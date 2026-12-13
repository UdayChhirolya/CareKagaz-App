// Phone: the sign-in session (tokens) lives in the phone's secure keychain
// (Android Keystore / iOS Keychain), encrypted by the phone itself and readable
// only by this app. Long values are split into parts, since the keychain holds
// about 2 KB per entry.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

const PART = 1800;
// Keychain keys may only use letters, digits, ".", "-" and "_".
const safe = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, '_');

async function readParts(key: string): Promise<string | null> {
  const count = Number(await SecureStore.getItemAsync(`${safe(key)}.n`));
  if (!count) return null;
  const parts = await Promise.all(Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${safe(key)}.${i}`)));
  return parts.some((p) => p == null) ? null : parts.join('');
}

async function removeParts(key: string) {
  const count = Number(await SecureStore.getItemAsync(`${safe(key)}.n`)) || 0;
  await Promise.all(Array.from({ length: count }, (_, i) => SecureStore.deleteItemAsync(`${safe(key)}.${i}`)));
  await SecureStore.deleteItemAsync(`${safe(key)}.n`);
}

export const sessionStore = {
  async getItem(key: string): Promise<string | null> {
    const kept = await readParts(key);
    if (kept != null) return kept;
    // Signed in before this update: move the session out of plain storage.
    const old = await AsyncStorage.getItem(key);
    if (old != null) {
      await sessionStore.setItem(key, old);
      await AsyncStorage.removeItem(key);
    }
    return old;
  },
  async setItem(key: string, value: string): Promise<void> {
    await removeParts(key);
    const parts = value.match(new RegExp(`[\\s\\S]{1,${PART}}`, 'g')) ?? [''];
    await Promise.all(parts.map((p, i) => SecureStore.setItemAsync(`${safe(key)}.${i}`, p)));
    await SecureStore.setItemAsync(`${safe(key)}.n`, String(parts.length));
  },
  async removeItem(key: string): Promise<void> {
    await removeParts(key);
    await AsyncStorage.removeItem(key);
  },
};
