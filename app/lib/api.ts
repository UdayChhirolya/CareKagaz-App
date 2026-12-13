import { Platform } from 'react-native';

import { filePart } from './filePart';
import { accessToken, endedHere } from './supabase';
import { currentVault } from './vault';

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000';

export type LabValue = { test_name: string; value: string; unit?: string | null; normal_range?: string | null };
export type Medicine = { name: string; dose?: string | null; timing?: string | null; duration?: string | null };

export type Category =
  | 'bill'
  | 'warranty'
  | 'insurance'
  | 'identity'
  | 'vehicle'
  | 'property'
  | 'bank'
  | 'education'
  | 'work'
  | 'prescription'
  | 'lab_report'
  | 'medical_other'
  | 'other';

export type ExtractedDocument = {
  category: Category;
  title: string;
  person_name?: string | null;
  issuer?: string | null;
  document_date?: string | null;
  expiry_date?: string | null;
  amount?: number | null;
  summary: string;
  lab_values: LabValue[];
  medicines: Medicine[];
  full_text: string;
  /** main language printed on it, e.g. Hindi */
  language?: string;
  /** search words in English, Hindi and Hinglish */
  keywords?: string | null;
};

export type PickedFile = { uri: string; name: string; mimeType: string; file?: File | null };

export type ReminderRepeat = 'none' | 'monthly' | 'yearly';
export type Reminder = {
  id: string;
  /** the paper's expiry date, or a date the user picked */
  on: 'expiry' | 'date';
  date?: string | null;
  before_days: number;
  channels: ('push' | 'email')[];
  repeat: ReminderRepeat;
  label?: string | null;
  /** "HH:MM", India time; 09:00 when not set */
  time?: string;
};

/** A photo or video attached to a note or document (stored encrypted). */
export type Media = { id: string; kind: 'image' | 'video'; mime_type: string; size: number; added_at: string };

type Extras = {
  note: string | null;
  pinned: boolean;
  pages: number;
  reminders: Reminder[];
  media?: Media[];
  /** one of your own folders (its id), or null: it shows in its category */
  folder?: string | null;
};

export type DocumentSummary = Extras & {
  id: string;
  member_id: string;
  category: Category;
  title: string;
  issuer: string | null;
  document_date: string | null;
  expiry_date: string | null;
  amount: number | null;
  mime_type: string;
  created_at: string;
  /** set while it waits in Recently deleted */
  deleted_at?: string | null;
  keywords?: string | null;
};

export type StoredDocument = ExtractedDocument & Extras & { id: string; member_id: string; mime_type: string; created_at: string };

export type DocumentPatch = Partial<
  Pick<StoredDocument, 'title' | 'category' | 'member_id' | 'person_name' | 'issuer' | 'document_date' | 'expiry_date' | 'amount' | 'summary' | 'note' | 'pinned' | 'folder'>
>;

export const RELATIONS = [
  'self',
  'spouse',
  'father',
  'mother',
  'son',
  'daughter',
  'grandfather',
  'grandmother',
  'sibling',
  'other',
] as const;
export type Relation = (typeof RELATIONS)[number];
export type EmergencyInfo = {
  blood_group?: string | null;
  allergies?: string | null;
  conditions?: string | null;
  medicines?: string | null;
  doctor?: string | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  notes?: string | null;
};
export type Member = { id: string; name: string; relation: Relation; created_at: string; info?: EmergencyInfo };

async function appendFiles(form: FormData, files: PickedFile[]) {
  for (const f of files) {
    if (Platform.OS === 'web') {
      const blob = f.file ?? (await (await fetch(f.uri)).blob());
      form.append('files', new File([blob], f.name, { type: f.mimeType }));
    } else {
      form.append('files', filePart(f.uri, f.mimeType));
    }
  }
}

export async function authHeaders(): Promise<Record<string, string>> {
  const token = await accessToken();
  if (!token) return {};
  const vault = currentVault();
  return vault ? { Authorization: `Bearer ${token}`, 'X-Vault': vault.owner_id } : { Authorization: `Bearer ${token}` };
}

// Website: the server refuses vault requests until the security PIN is entered
// (423). The PIN screen listens for that and shows itself again.
const pinNeeded = new Set<() => void>();
export function onPinNeeded(fn: () => void): () => void {
  pinNeeded.add(fn);
  return () => {
    pinNeeded.delete(fn);
  };
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), ...(await authHeaders()) },
    });
  } catch {
    throw Object.assign(new Error("You're offline. Check your internet and try again."), { offline: true });
  }
  if (res.status === 401) {
    // Only this device: the account may now be signed in somewhere else.
    await endedHere();
    throw new Error('Your session ended. Please sign in again.');
  }
  if (res.status === 423) pinNeeded.forEach((fn) => fn());
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const detail = typeof body?.detail === 'string' ? body.detail : null;
    throw Object.assign(new Error(detail ?? `Something went wrong (${res.status}). Please try again.`), { status: res.status });
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json' },
});

// Members
export const listMembers = () => request<Member[]>('/members');
export const addMember = (name: string, relation: Relation) => request<Member>('/members', json('POST', { name, relation }));
export const updateMember = (id: string, name: string, relation: Relation) =>
  request<Member>(`/members/${id}`, json('PUT', { name, relation }));
export const deleteMember = (id: string) => request<void>(`/members/${id}`, { method: 'DELETE' });
export const setMemberInfo = (id: string, info: EmergencyInfo) => request<Member>(`/members/${id}/info`, json('PUT', info));

// Documents
/** Read a paper: one photo or PDF, or several photos of a multi-page paper. */
export type Extracted = ExtractedDocument & {
  duplicate_of?: { id: string; title: string } | null;
  /** one of your own folders, when one of your auto-filing rules matched */
  folder?: string | null;
  folder_name?: string | null;
};

export async function extractDocument(files: PickedFile[]): Promise<Extracted> {
  const form = new FormData();
  await appendFiles(form, files);
  return request('/documents/extract', { method: 'POST', body: form });
}

export async function saveDocument(files: PickedFile[], doc: ExtractedDocument, memberId: string, note?: string, folder?: string | null): Promise<StoredDocument> {
  const form = new FormData();
  await appendFiles(form, files);
  form.append('document', JSON.stringify(doc));
  form.append('member_id', memberId);
  if (note?.trim()) form.append('note', note.trim().slice(0, 300));
  if (folder) form.append('folder', folder);
  return request('/documents', { method: 'POST', body: form });
}

export const listDocuments = () => request<DocumentSummary[]>('/documents');
export const getDocument = (id: string) => request<StoredDocument>(`/documents/${id}`);
/** Moves it to Recently deleted, where it waits 30 days. */
/** Ids of documents whose full text, summary or Hindi/English keywords match. */
export const searchDocuments = (q: string) => request<string[]>(`/documents/search?q=${encodeURIComponent(q)}`);
export const deleteDocument = (id: string) => request<void>(`/documents/${id}`, { method: 'DELETE' });
export const deleteForever = (id: string) => request<void>(`/documents/${id}?forever=true`, { method: 'DELETE' });
export const listTrash = () => request<DocumentSummary[]>('/trash');
export const restoreDocument = (id: string) => request<DocumentSummary>(`/documents/${id}/restore`, { method: 'POST' });
export const emptyTrash = () => request<void>('/trash', { method: 'DELETE' });
/** One ZIP of every document, in category folders. */
export const exportUrl = () => `${API_URL}/export`;
export const patchDocument = (id: string, changes: DocumentPatch) =>
  request<StoredDocument>(`/documents/${id}`, json('PATCH', changes));
// Your own folders. A document moved into one shows there instead of its category.
export type UserFolder = { id: string; name: string; created_at: string };
export const listFolders = () => request<UserFolder[]>('/folders');
export const createFolder = (name: string) => request<UserFolder>('/folders', json('POST', { name }));
export const renameFolder = (id: string, name: string) => request<UserFolder>(`/folders/${id}`, json('PUT', { name }));
export const deleteFolder = (id: string) => request<void>(`/folders/${id}`, { method: 'DELETE' });

// Auto-filing rules: new documents of a kind go into one of your folders by themselves.
export type FilingRule = { id: string; folder_id: string; what: string; created_at: string };
export const listRules = () => request<FilingRule[]>('/filing-rules');
export const addRule = (folder_id: string, what: string) => request<FilingRule>('/filing-rules', json('POST', { folder_id, what }));
export const deleteRule = (id: string) => request<void>(`/filing-rules/${id}`, { method: 'DELETE' });

export const setReminders = (id: string, reminders: Reminder[]) =>
  request<StoredDocument>(`/documents/${id}/reminders`, json('PUT', { reminders }));
export const documentFileUrl = (id: string) => `${API_URL}/documents/${id}/file`;
/** A small JPEG of a photo document, for lists (the server makes it once). */
export const documentThumbUrl = (id: string) => `${API_URL}/documents/${id}/file?thumb=true`;

// Photos and videos on a note or document
export const mediaUrl = (docId: string, mediaId: string) => `${API_URL}/documents/${docId}/media/${mediaId}`;
export async function addMedia(docId: string, files: PickedFile[]): Promise<StoredDocument> {
  const form = new FormData();
  await appendFiles(form, files);
  return request<StoredDocument>(`/documents/${docId}/media`, { method: 'POST', body: form });
}
export const deleteMedia = (docId: string, mediaId: string) =>
  request<StoredDocument>(`/documents/${docId}/media/${mediaId}`, { method: 'DELETE' });

// Ask a question about your papers
export type AnswerFact = { label: string; value: string };
export type AnswerChoice = { label: string; question: string };
export type AskResult = { answer: string; facts?: AnswerFact[]; choices?: AnswerChoice[]; documents: DocumentSummary[]; saved?: boolean; rule_saved?: boolean };
export type Lang = 'en' | 'hi' | 'hinglish';
/** `previous`: the last few questions in this chat, so short follow-ups make sense. A message that
 * tells something to keep ("my blood group is B+") comes back `saved`, filed as a note. */
export const askPapers = (
  question: string,
  previous: { question: string; answer: string }[] = [],
  opts: { language?: Lang; reminderTime?: string } = {},
) =>
  request<AskResult>(
    '/ask',
    json('POST', { question, previous: previous.slice(-4), language: opts.language ?? 'en', reminder_time: opts.reminderTime ?? '09:00' }),
  );

export type NoteResult = { document: StoredDocument; confirmation: string; details: AnswerFact[]; emergency_updated: boolean; reminder: boolean };
/** Something to keep, typed in your own words; the AI files it in the right category. */
export const addNote = (text: string, opts: { memberId?: string | null; language?: Lang; reminderTime?: string } = {}) =>
  request<NoteResult>(
    '/notes',
    json('POST', { text, member_id: opts.memberId ?? null, language: opts.language ?? 'en', reminder_time: opts.reminderTime ?? '09:00' }),
  );

/** Send a recorded question; get it back as English text. */
export async function transcribeQuestion(audio: { uri: string; mimeType: string; blob?: Blob }): Promise<string> {
  const form = new FormData();
  if (audio.blob) form.append('audio', new File([audio.blob], 'question', { type: audio.mimeType }));
  else form.append('audio', filePart(audio.uri, audio.mimeType));
  const r = await request<{ text: string }>('/ask/transcribe', { method: 'POST', body: form });
  return r.text;
}

// Share one document with a link that stops working after a while
export type ShareLink = { url: string; expires_at: string; has_pin?: boolean };
export const shareLink = (id: string, hours: number, pin?: string) =>
  request<ShareLink>(`/documents/${id}/share`, json('POST', { hours, pin: pin || null }));
export const stopSharing = (id: string) => request<void>(`/documents/${id}/share`, { method: 'DELETE' });

export type SharedDocument = {
  title: string;
  category: Category;
  issuer: string | null;
  document_date: string | null;
  expiry_date: string | null;
  mime_type: string;
  expires_at: string;
  /** a PIN link: nothing shows until the PIN is typed */
  needs_pin?: boolean;
  /** given once the PIN is right; opens the file */
  key?: string | null;
};
export const sharedFileUrl = (token: string, key?: string | null) =>
  `${API_URL}/public/share/${encodeURIComponent(token)}/file${key ? `?key=${encodeURIComponent(key)}` : ''}`;
export async function unlockShared(token: string, pin: string): Promise<SharedDocument> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/public/share/${encodeURIComponent(token)}/unlock`, json('POST', { pin }));
  } catch {
    throw new Error("Can't reach CareKagaz. Check your internet and try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(typeof body?.detail === 'string' ? body.detail : 'Could not open.'), { status: res.status });
  return body as SharedDocument;
}
export async function getShared(token: string): Promise<SharedDocument> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/public/share/${encodeURIComponent(token)}`);
  } catch {
    throw new Error("Can't reach CareKagaz. Check your internet and try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(typeof body?.detail === 'string' ? body.detail : 'This link could not be opened.');
  return body as SharedDocument;
}

// Import from a link (Google Drive folder/file, Google Docs, Dropbox, any PDF URL)
export type ImportItem = { source: string; name: string };
export type ImportList = { title: string; items: ImportItem[]; skipped: string[] };
export type ImportResult = {
  status: 'saved' | 'duplicate';
  document?: StoredDocument | null;
  duplicate_of?: { id: string; title: string } | null;
  name: string;
};
export const findInLink = (url: string) => request<ImportList>('/import/list', json('POST', { url }));
export const importItem = (source: string, memberId?: string) =>
  request<ImportResult>('/import/one', json('POST', { source, member_id: memberId ?? null }));

/** True when a request failed because there is no internet (or the server can't be reached). */
export const isOffline = (e: unknown) => !!(e && typeof e === 'object' && 'offline' in e && (e as { offline?: boolean }).offline);

// Profile photo (yours, uploaded). Without one, the app uses your Google photo.
export type PhotoCrop = { x: number; y: number; w: number; h: number };
export async function uploadPhoto(p: { uri: string; mimeType: string; file?: Blob | null; crop?: PhotoCrop }): Promise<void> {
  const form = new FormData();
  if (p.crop) form.append('crop', JSON.stringify(p.crop));
  if (Platform.OS === 'web') {
    const blob = p.file ?? (await (await fetch(p.uri)).blob());
    form.append('photo', new File([blob], 'photo', { type: p.mimeType }));
  } else {
    form.append('photo', filePart(p.uri, p.mimeType));
  }
  await request<void>('/me/photo', { method: 'PUT', body: form });
}
export const removePhoto = () => request<void>('/me/photo', { method: 'DELETE' });


// History of questions (kept on the server, newest first)
export type HistoryItem = {
  id: string;
  question: string;
  answer: string;
  documents: { id: string; title: string; category: Category }[];
  facts?: AnswerFact[];
  asked_at: string;
};
export const getHistory = () => request<HistoryItem[]>('/history');
export const clearHistory = () => request<void>('/history', { method: 'DELETE' });
export const deleteHistoryItem = (id: string) => request<void>(`/history/${id}`, { method: 'DELETE' });

// Security PIN (asked before the vault opens on the website)
export type PinState = { set: boolean; locked: boolean };
export const getPinState = () => request<PinState>('/me/pin');
export const setPin = (pin: string, current?: string) => request<PinState>('/me/pin', json('PUT', { pin, current: current ?? null }));
export const checkPin = (pin: string) => request<{ ok: boolean; left: number }>('/me/pin/check', json('POST', { pin }));

// Family access: let someone else see your vault, with the rights you pick
export type AccessGrant = {
  id: string;
  owner_id: string;
  owner_name: string;
  owner_email: string;
  email: string;
  can_add: boolean;
  can_delete: boolean;
  created_at: string;
};
export const listAccess = () => request<{ given: AccessGrant[]; received: AccessGrant[] }>('/access');
export const giveAccess = (email: string, can_add: boolean, can_delete: boolean) =>
  request<AccessGrant>('/access', json('POST', { email, can_add, can_delete }));
export const changeAccess = (id: string, can_add: boolean, can_delete: boolean) =>
  request<AccessGrant>(`/access/${id}`, json('PUT', { can_add, can_delete }));
export const removeAccess = (id: string) => request<void>(`/access/${id}`, { method: 'DELETE' });

// Activity log: what family members did in your documents (only you see it)
export type ActivityEntry = { id: string; at: string; by: string; action: string; doc_id: string | null; title: string | null };
export const listActivity = () => request<ActivityEntry[]>('/activity');

// Delete my account: every document, photo, note, person and setting, and the sign-in.
// First a 6-digit code is emailed to the account's own address; deleting needs it.
export const sendDeleteCode = () => request<{ sent_to: string }>('/me/delete-code', { method: 'POST' });
export const deleteAccount = (code: string) => request<void>('/me', json('DELETE', { confirm: 'DELETE', code }));
