// Small things kept on the device so they open with no internet:
// the emergency card and the list of pinned documents.
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { DocumentSummary, Member } from './api';

const EMERGENCY = 'carekagaz.offline.emergency';
const PINNED = 'carekagaz.offline.pinned';

export type EmergencySnapshot = {
  savedAt: string;
  members: Member[];
  /** key documents per member: insurance, IDs, latest medical */
  docs: Record<string, Pick<DocumentSummary, 'id' | 'title' | 'issuer' | 'category' | 'expiry_date'>[]>;
};

export async function saveEmergency(s: EmergencySnapshot) {
  await AsyncStorage.setItem(EMERGENCY, JSON.stringify(s)).catch(() => {});
}

export async function loadEmergency(): Promise<EmergencySnapshot | null> {
  try {
    const v = await AsyncStorage.getItem(EMERGENCY);
    return v ? (JSON.parse(v) as EmergencySnapshot) : null;
  } catch {
    return null;
  }
}

export async function savePinnedList(docs: DocumentSummary[]) {
  await AsyncStorage.setItem(PINNED, JSON.stringify(docs)).catch(() => {});
}

export async function loadPinnedList(): Promise<DocumentSummary[]> {
  try {
    const v = await AsyncStorage.getItem(PINNED);
    return v ? (JSON.parse(v) as DocumentSummary[]) : [];
  } catch {
    return [];
  }
}

export async function clearOffline() {
  await AsyncStorage.multiRemove([EMERGENCY, PINNED]).catch(() => {});
}
