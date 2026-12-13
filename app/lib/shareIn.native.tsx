// Files shared to CareKagaz from WhatsApp, Gmail, Files and so on (Android).
// They wait here until the Add screen picks them up and reads them. Shared
// links (a Drive folder from the Drive app, a PDF link) open Import from a link.
import { router } from 'expo-router';
import { ShareIntentProvider, useShareIntentContext } from 'expo-share-intent';
import { useEffect, type ReactNode } from 'react';

import type { PickedFile } from './api';

let pending: PickedFile[] | null = null;

export function ShareInProvider({ children }: { children: ReactNode }) {
  return <ShareIntentProvider options={{ resetOnBackground: true }}>{children}</ShareIntentProvider>;
}

/** Call once from the root layout; `ready` is true when signed in and set up. */
export function useShareIn(ready: boolean) {
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntentContext();
  useEffect(() => {
    if (!ready || !hasShareIntent) return;
    const files = (shareIntent.files ?? [])
      .filter((f) => f.mimeType?.startsWith('image/') || f.mimeType === 'application/pdf')
      .map((f, i) => ({
        uri: f.path.startsWith('file://') || f.path.startsWith('content://') ? f.path : `file://${f.path}`,
        name: f.fileName || `shared-${i + 1}.${f.mimeType === 'application/pdf' ? 'pdf' : 'jpg'}`,
        mimeType: f.mimeType,
      }));
    // A shared link (from the Drive app, a browser, a chat) opens Import from a link.
    const link = (shareIntent.webUrl || shareIntent.text || '').match(/https?:\/\/\S+/)?.[0];
    resetShareIntent();
    if (!files.length && link) {
      router.navigate({ pathname: '/import', params: { url: link } });
      return;
    }
    if (!files.length) return;
    // A PDF is one document; several photos become pages of one document.
    const pdf = files.find((f) => f.mimeType === 'application/pdf');
    pending = pdf ? [pdf] : files.slice(0, 20);
    router.navigate({ pathname: '/scan', params: { shared: String(Date.now()) } });
  }, [ready, hasShareIntent, shareIntent, resetShareIntent]);
}

export function takeSharedFiles(): PickedFile[] | null {
  const f = pending;
  pending = null;
  return f;
}
