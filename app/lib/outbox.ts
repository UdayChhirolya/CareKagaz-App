// Website: uploads need the internet (a browser can't keep the files safely
// until it's back), so there is no waiting list here.
import type { Member, PickedFile } from './api';

export type Queued = { id: string; owner?: string; added: string; files: PickedFile[] };
export const outboxSupported = false;
export async function listOutbox(): Promise<Queued[]> {
  return [];
}
export async function addToOutbox(_owner: string, _files: PickedFile[]): Promise<void> {}
export async function flushOutbox(_owner: string, _members: Member[]): Promise<{ saved: number; left: number }> {
  return { saved: 0, left: 0 };
}
export async function clearOutbox(): Promise<void> {}
