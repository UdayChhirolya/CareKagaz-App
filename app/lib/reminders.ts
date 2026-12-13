// Reminders the user set on a paper. Same date rules as backend/app/reminders.py
// (which sends the email); keep the two in step.
import type { DocumentSummary, Reminder, ReminderRepeat } from './api';
import { formatDate } from './documents';

/** Reminders go at 9 am unless you pick another time (Profile sets your usual one). */
export const DEFAULT_TIME = '09:00';
export const isTime = (t: unknown): t is string => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

/** "18:30" -> "6:30 pm" */
export function timeText(hhmm?: string | null): string {
  const [h, m] = (isTime(hhmm) ? hhmm : DEFAULT_TIME).split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

export const BEFORE_OPTIONS: { days: number; label: string }[] = [
  { days: 0, label: 'On the day' },
  { days: 1, label: '1 day before' },
  { days: 7, label: '1 week before' },
  { days: 15, label: '15 days before' },
  { days: 30, label: '1 month before' },
];

export const REPEAT_OPTIONS: { key: ReminderRepeat; label: string }[] = [
  { key: 'none', label: 'Just once' },
  { key: 'monthly', label: 'Every month' },
  { key: 'yearly', label: 'Every year' },
];

const parse = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Same day `n` months later; the 31st becomes the last day of a shorter month. */
function addMonths(d: Date, n: number): Date {
  const y = d.getFullYear();
  const m = d.getMonth() + n;
  const last = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(d.getDate(), last));
}

function targetDate(r: Reminder, doc: { expiry_date?: string | null }): Date | null {
  return r.on === 'expiry' ? parse(doc.expiry_date) : parse(r.date);
}

export type Occurrence = { fireAt: Date; about: Date };

/** The next `count` times this reminder goes off, from `now` on. */
export function upcoming(r: Reminder, doc: { expiry_date?: string | null }, now = new Date(), count = 1): Occurrence[] {
  const target = targetDate(r, doc);
  if (!target) return [];
  const step = r.repeat === 'monthly' ? 1 : r.repeat === 'yearly' ? 12 : 0;
  const out: Occurrence[] = [];
  for (let k = 0; out.length < count && k < 600; k++) {
    if (k > 0 && !step) break;
    const about = step ? addMonths(target, k * step) : target;
    const fireAt = new Date(about);
    fireAt.setDate(fireAt.getDate() - r.before_days);
    const [h, m] = (isTime(r.time) ? r.time : DEFAULT_TIME).split(':').map(Number);
    fireAt.setHours(h, m, 0, 0);
    if (fireAt > now) out.push({ fireAt, about });
  }
  return out;
}

function beforeText(days: number): string {
  return BEFORE_OPTIONS.find((o) => o.days === days)?.label ?? `${days} days before`;
}

/** "15 days before expiry · Every year" */
export function describe(r: Reminder): string {
  const when = r.before_days === 0 ? (r.on === 'expiry' ? 'On the expiry date' : `On ${formatDate(r.date)}`) : `${beforeText(r.before_days)} ${r.on === 'expiry' ? 'expiry' : formatDate(r.date)}`;
  const rep = r.repeat === 'none' ? null : REPEAT_OPTIONS.find((o) => o.key === r.repeat)?.label;
  return [when, timeText(r.time), rep].filter(Boolean).join(' · ');
}

export function channelsText(r: Reminder): string {
  return r.channels.map((c) => (c === 'push' ? 'Phone' : 'Email')).join(' + ');
}

export type PlannedReminder = { key: string; doc: DocumentSummary; reminder: Reminder; next: Occurrence | null };

/** Every reminder across the family's papers, soonest first; finished ones last. */
export function allReminders(docs: DocumentSummary[], now = new Date()): PlannedReminder[] {
  const out: PlannedReminder[] = [];
  for (const doc of docs)
    for (const reminder of doc.reminders ?? [])
      out.push({ key: `${doc.id}-${reminder.id}`, doc, reminder, next: upcoming(reminder, doc, now)[0] ?? null });
  return out.sort((a, b) => (a.next?.fireAt.getTime() ?? Infinity) - (b.next?.fireAt.getTime() ?? Infinity));
}

export const newReminderId = () => Math.random().toString(36).slice(2, 10);
