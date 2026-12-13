// Whose vault the app is showing: your own (null), or one a family member
// shared with you. Every request carries it as X-Vault; the server checks the
// rights the owner gave. Starts as your own each time the app opens.
import { useSyncExternalStore } from 'react';

export type SharedVault = {
  owner_id: string;
  owner_name: string;
  owner_email: string;
  can_add: boolean;
  can_delete: boolean;
};

let active: SharedVault | null = null;
const listeners = new Set<() => void>();

export const currentVault = () => active;

export function setVault(v: SharedVault | null) {
  active = v;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useVault(): SharedVault | null {
  return useSyncExternalStore(subscribe, () => active, () => active);
}

/** "Rajesh" from the owner's name, else from their email. */
export const vaultName = (v: SharedVault) => v.owner_name.split(' ')[0] || v.owner_email.split('@')[0];

export function rightsText(r: { can_add: boolean; can_delete: boolean }) {
  if (r.can_add && r.can_delete) return 'Full access';
  if (r.can_add) return 'Can view, add and edit';
  if (r.can_delete) return 'Can view and delete';
  return 'Can only view';
}
