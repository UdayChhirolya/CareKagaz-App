// Web: browsers can't be trusted to deliver these, so the website relies on
// the daily email instead. The phone version lives in notifications.native.ts.
import type { DocumentSummary, Member } from './api';

export const notificationsSupported = false;
export async function syncNotifications(_docs: DocumentSummary[], _members: Member[]): Promise<void> {}
export async function notificationPermission(): Promise<'granted' | 'denied' | 'undetermined'> {
  return 'denied';
}
export async function askNotificationPermission(): Promise<boolean> {
  return false;
}
export function useNotificationTaps(): void {}
