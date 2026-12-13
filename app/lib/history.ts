// History: the questions you asked (kept on the server, with a copy here so it
// shows offline) and the documents you opened (kept on this device).
import AsyncStorage from '@react-native-async-storage/async-storage';

import { clearHistory, getHistory, type DocumentSummary, type HistoryItem } from './api';

const QUESTIONS = 'carekagaz.history.questions';
const VIEWED = 'carekagaz.history.viewed';
const MAX_VIEWED = 50;

export type Viewed = Pick<DocumentSummary, 'id' | 'title' | 'category' | 'mime_type' | 'member_id'> & { viewed_at: string };

async function read<T>(key: string): Promise<T[]> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

const savedQuestions = () => read<HistoryItem>(QUESTIONS);

/** Fresh from the server; falls back to the saved copy when offline. */
export async function loadQuestions(): Promise<{ items: HistoryItem[]; offline: boolean }> {
  try {
    const items = await getHistory();
    AsyncStorage.setItem(QUESTIONS, JSON.stringify(items)).catch(() => {});
    return { items, offline: false };
  } catch {
    return { items: await savedQuestions(), offline: true };
  }
}

export async function forgetQuestion(id: string) {
  const left = (await savedQuestions()).filter((q) => q.id !== id);
  await AsyncStorage.setItem(QUESTIONS, JSON.stringify(left)).catch(() => {});
}

export const loadViewed = () => read<Viewed>(VIEWED);

export async function rememberViewed(d: Pick<DocumentSummary, 'id' | 'title' | 'category' | 'mime_type' | 'member_id'>) {
  const item: Viewed = { id: d.id, title: d.title, category: d.category, mime_type: d.mime_type, member_id: d.member_id, viewed_at: new Date().toISOString() };
  const list = [item, ...(await loadViewed()).filter((v) => v.id !== d.id)].slice(0, MAX_VIEWED);
  await AsyncStorage.setItem(VIEWED, JSON.stringify(list)).catch(() => {});
}

export async function clearViewed() {
  await AsyncStorage.removeItem(VIEWED).catch(() => {});
}

/** Questions everywhere (server too) and opened documents on this device. Needs the internet for the server part. */
export async function clearAllHistory() {
  await clearHistory();
  await AsyncStorage.multiRemove([QUESTIONS, VIEWED]).catch(() => {});
}

/** "2 h ago", "Yesterday", "3 Nov". */
export function when(iso: string): string {
  const t = new Date(iso).getTime();
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
