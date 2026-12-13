// Documents opened in this session, kept in memory so they show at once.
// Its own file so the sign-out code can clear it without importing screens' hooks.
import type { StoredDocument } from './api';

export const documentCache = new Map<string, StoredDocument>();

/** Signing out: forget documents held in memory too. */
export function forgetDocumentCache() {
  documentCache.clear();
}
