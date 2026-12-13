// Website: open, download and share a saved paper. Files need the user's
// token, so we fetch them once and hand the browser a blob URL.
import { authHeaders, documentFileUrl, type DocumentSummary, type Media } from './api';

type Paper = Pick<DocumentSummary, 'id' | 'title' | 'mime_type'>;
const blobs = new Map<string, { url: string; blob: Blob }>();
const loading = new Map<string, Promise<string>>();

function fileName(p: Paper): string {
  const ext = p.mime_type === 'application/pdf' ? 'pdf' : (p.mime_type.split('/')[1] ?? 'jpg').replace('jpeg', 'jpg');
  return `${p.title.replace(/[^A-Za-z0-9 ._-]+/g, '').trim() || 'document'}.${ext}`;
}

/** Fetch the file (cached). Call early so a later tap can open it instantly. */
export async function loadPaper(p: Paper): Promise<string> {
  const hit = blobs.get(p.id);
  if (hit) return hit.url;
  // Already on its way (the details screen starts it early): wait for that one.
  const pending = loading.get(p.id);
  if (pending) return pending;
  const job = (async () => {
    const res = await fetch(documentFileUrl(p.id), { headers: await authHeaders() });
    if (!res.ok) throw new Error('Could not load this document. Please try again.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    blobs.set(p.id, { url, blob });
    return url;
  })().finally(() => loading.delete(p.id));
  loading.set(p.id, job);
  return job;
}

/** Open in a new tab. Must run inside a tap handler, after loadPaper finished. */
export function openLoadedPaper(p: Paper): boolean {
  const hit = blobs.get(p.id);
  if (!hit) return false;
  window.open(hit.url, '_blank', 'noopener');
  return true;
}

export async function openPaper(p: Paper): Promise<void> {
  if (!openLoadedPaper(p)) {
    await loadPaper(p);
    openLoadedPaper(p);
  }
}

export async function downloadPaper(p: Paper): Promise<void> {
  const url = await loadPaper(p);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(p);
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function sharePaper(p: Paper): Promise<void> {
  await loadPaper(p);
  const hit = blobs.get(p.id)!;
  const file = new File([hit.blob], fileName(p), { type: p.mime_type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: p.title });
      return;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
    }
  }
  await downloadPaper(p);
}

/** The website doesn't keep files offline. */
export async function keepOffline(_docs: Paper[]): Promise<void> {}
export const offlineSupported = false;

/** The website plays videos right inside the viewer, so there's nothing to hand over. */
export async function openMedia(_docId: string, _m: Media): Promise<void> {}

/** On sign-out: drop the documents held in this tab's memory. */
export async function forgetFiles(): Promise<void> {
  for (const { url } of blobs.values()) URL.revokeObjectURL(url);
  blobs.clear();
}
