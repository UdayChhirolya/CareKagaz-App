// Phone: download a saved paper once, then open it in the phone's own viewer
// (PDF reader, gallery) or share it to WhatsApp, Drive, email and so on.
import { Directory, File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { authHeaders, documentFileUrl, mediaUrl, type DocumentSummary, type Media } from './api';

type Paper = Pick<DocumentSummary, 'id' | 'title' | 'mime_type'>;

function fileName(p: Paper): string {
  const ext = p.mime_type === 'application/pdf' ? 'pdf' : (p.mime_type.split('/')[1] ?? 'jpg').replace('jpeg', 'jpg');
  return `${p.title.replace(/[^A-Za-z0-9 ._-]+/g, '').trim() || 'document'}.${ext}`;
}

const loading = new Map<string, Promise<File>>();

// Pinned documents are kept here (not in the cache, which the phone may
// clear) so they open with no internet.
const offlineDir = () => new Directory(Paths.document, 'offline');
const offlineFile = (p: Pick<Paper, 'id'>) => offlineDir().list().find((f) => f instanceof File && f.name.startsWith(`${p.id}-`)) as File | undefined;

async function localFile(p: Paper): Promise<File> {
  try {
    const kept = offlineDir().exists ? offlineFile(p) : undefined;
    if (kept && kept.size > 0) return kept;
  } catch {
    // fall through to the cache
  }
  const target = new File(Paths.cache, `${p.id}-${fileName(p)}`);
  if (target.exists && target.size > 0) return target;
  let job = loading.get(p.id);
  if (!job) {
    job = (async () =>
      File.downloadFileAsync(documentFileUrl(p.id), target, { headers: await authHeaders(), idempotent: true }))();
    loading.set(p.id, job);
  }
  try {
    return await job;
  } catch {
    throw new Error('Could not download this document. Check your internet and try again.');
  } finally {
    loading.delete(p.id);
  }
}

/** Fetch ahead of time so opening feels instant. Returns the local file URI. */
export async function loadPaper(p: Paper): Promise<string> {
  return (await localFile(p)).uri;
}

export async function openPaper(p: Paper): Promise<void> {
  const f = await localFile(p);
  if (Platform.OS === 'android') {
    try {
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: f.contentUri,
        type: p.mime_type,
        flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
      });
      return;
    } catch {
      // no app for this type: fall back to the share sheet
    }
  }
  await Sharing.shareAsync(f.uri, { mimeType: p.mime_type, dialogTitle: p.title, UTI: p.mime_type === 'application/pdf' ? 'com.adobe.pdf' : undefined });
}

export async function sharePaper(p: Paper): Promise<void> {
  const f = await localFile(p);
  await Sharing.shareAsync(f.uri, { mimeType: p.mime_type, dialogTitle: `Share ${p.title}` });
}

export const downloadPaper = sharePaper;
export function openLoadedPaper(_p: Paper): boolean {
  return false;
}

/** Keep these documents on the phone; forget ones that are no longer pinned. */
export async function keepOffline(docs: Paper[]): Promise<void> {
  try {
    const dir = offlineDir();
    if (!dir.exists) dir.create({ intermediates: true });
    const want = new Set(docs.map((d) => d.id));
    for (const f of dir.list()) {
      if (f instanceof File && !want.has(f.name.split('-')[0])) f.delete();
    }
    for (const d of docs) {
      if (offlineFile(d)) continue;
      const target = new File(dir, `${d.id}-${fileName(d)}`);
      await File.downloadFileAsync(documentFileUrl(d.id), target, { headers: await authHeaders(), idempotent: true }).catch(() => {});
    }
  } catch {
    // offline copies are a bonus; never break the app over them
  }
}

export const offlineSupported = true;

/** Play a video in the phone's own player: fetch it once (decrypted by the
 * server for this signed-in user) into the cache, then hand it over. */
export async function openMedia(docId: string, m: Media): Promise<void> {
  const ext = m.mime_type.split('/')[1]?.replace('quicktime', 'mov') ?? 'mp4';
  const target = new File(Paths.cache, `${docId}-media-${m.id}.${ext}`);
  if (!target.exists || target.size === 0) {
    await File.downloadFileAsync(mediaUrl(docId, m.id), target, { headers: await authHeaders(), idempotent: true });
  }
  if (Platform.OS === 'android') {
    try {
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', { data: target.contentUri, type: m.mime_type, flags: 1 });
      return;
    } catch {
      // no video app: fall back to the share sheet
    }
  }
  await Sharing.shareAsync(target.uri, { mimeType: m.mime_type });
}

/** On sign-out: delete every document file this app kept on the phone,
 * so nothing is left for the next person on a shared phone. */
export async function forgetFiles(): Promise<void> {
  try {
    const dir = offlineDir();
    if (dir.exists) dir.delete();
    for (const f of new Directory(Paths.cache).list()) {
      // downloaded documents, full backups and copies made for uploading
      if (f instanceof File && /^([0-9a-f-]{8,}-|CareKagaz backup |upload-)/i.test(f.name)) f.delete();
    }
  } catch {
    // nothing kept, or already gone
  }
}
