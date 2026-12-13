import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import type { DocumentSummary, Member } from './api';
import { formatDate } from './documents';
import { upcoming } from './reminders';

export const notificationsSupported = true;
const CHANNEL = 'reminders';
// Android allows about 500 pending alarms per app; stay well under it.
const MAX_DATED = 300;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function notificationPermission() {
  return (await Notifications.getPermissionsAsync()).status;
}

export async function askNotificationPermission(): Promise<boolean> {
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  if (!cur.canAskAgain) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

let running: Promise<void> | null = null;

/** Replace every scheduled reminder with the current plan. Safe to call often. */
export function syncNotifications(docs: DocumentSummary[], members: Member[]): Promise<void> {
  const job = (running ?? Promise.resolve()).then(() => doSync(docs, members)).catch(() => {});
  running = job;
  return job;
}

function whenText(days: number) {
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
}

async function doSync(docs: DocumentSummary[], members: Member[]) {
  const names = new Map(members.map((m) => [m.id, m.relation === 'self' ? '' : m.name]));
  const now = new Date();
  const planned: { key: string; title: string; body: string; at: Date; docId: string }[] = [];
  for (const d of docs) {
    for (const r of d.reminders ?? []) {
      if (!r.channels.includes('push')) continue;
      // Repeating reminders: schedule the next few; the app tops them up each time it opens.
      for (const [n, o] of upcoming(r, d, now, r.repeat === 'none' ? 1 : 6).entries()) {
        const who = names.get(d.member_id);
        const what = r.on === 'expiry' ? 'expires' : 'is due';
        planned.push({
          key: `${d.id}-${r.id}-${n}`,
          title: `${d.title}${who ? ` (${who})` : ''} ${what} ${whenText(r.before_days)}`,
          body: [r.label, formatDate(o.about.toISOString())].filter(Boolean).join(' · '),
          at: o.fireAt,
          docId: d.id,
        });
      }
    }
  }
  planned.sort((a, b) => a.at.getTime() - b.at.getTime());

  if (!planned.length) {
    await Notifications.cancelAllScheduledNotificationsAsync();
    return;
  }
  if (!(await askNotificationPermission())) return;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Reminders',
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: '#0F5446',
    });
  }
  await Notifications.cancelAllScheduledNotificationsAsync();
  for (const r of planned.slice(0, MAX_DATED)) {
    await Notifications.scheduleNotificationAsync({
      identifier: r.key,
      content: { title: r.title, body: r.body, data: { docId: r.docId } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at, channelId: CHANNEL },
    });
  }
}

/** Tapping a reminder opens the paper it is about. */
export function useNotificationTaps() {
  useEffect(() => {
    const open = (r: Notifications.NotificationResponse | null) => {
      const id = r?.notification.request.content.data?.docId;
      if (typeof id === 'string') router.push(`/document/${id}`);
    };
    const last = Notifications.getLastNotificationResponse();
    if (last) open(last);
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, []);
}
