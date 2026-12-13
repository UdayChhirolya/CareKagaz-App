// The website can't receive files shared from other apps; the phone version
// lives in shareIn.native.tsx.
import type { ReactNode } from 'react';

import type { PickedFile } from './api';

export function ShareInProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function useShareIn(_ready: boolean) {}

export function takeSharedFiles(): PickedFile[] | null {
  return null;
}
