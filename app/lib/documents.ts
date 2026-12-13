import {
  BookOpen,
  Briefcase,
  Car,
  FileText,
  FlaskConical,
  Home,
  IdCard,
  Landmark,
  Pill,
  ReceiptIndianRupee,
  ShieldCheck,
  ShieldPlus,
  Stethoscope,
  type LucideIcon,
} from '@/components/icons';

import { say } from './strings';
import type { Category, DocumentSummary, Member, Relation } from './api';

export const categoryMeta: Record<Category, { label: string; icon: LucideIcon; health?: boolean }> = {
  bill: { label: 'Bill', icon: ReceiptIndianRupee },
  warranty: { label: 'Warranty', icon: ShieldCheck },
  insurance: { label: 'Insurance', icon: ShieldPlus },
  identity: { label: 'ID', icon: IdCard },
  vehicle: { label: 'Vehicle', icon: Car },
  property: { label: 'Property', icon: Home },
  bank: { label: 'Bank', icon: Landmark },
  education: { label: 'Education', icon: BookOpen },
  work: { label: 'Work', icon: Briefcase },
  prescription: { label: 'Prescription', icon: Pill, health: true },
  lab_report: { label: 'Lab report', icon: FlaskConical, health: true },
  medical_other: { label: 'Medical', icon: Stethoscope, health: true },
  other: { label: 'Other', icon: FileText },
};

export const relationLabel: Record<Relation, string> = {
  self: 'You',
  spouse: 'Spouse',
  father: 'Father',
  mother: 'Mother',
  son: 'Son',
  daughter: 'Daughter',
  grandfather: 'Grandfather',
  grandmother: 'Grandmother',
  sibling: 'Sibling',
  other: 'Family',
};

export const isHealth = (c: Category) => !!categoryMeta[c]?.health;

export function memberLabel(m?: Member): string {
  if (!m) return say('common.unknown');
  return m.relation === 'self' ? say('common.you') : m.name.split(' ')[0];
}

const parse = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function formatDate(iso?: string | null, withYear = true): string | null {
  const d = parse(iso);
  if (!d) return iso ?? null;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
}

export function dateParts(iso?: string | null): { day: string; month: string; year: string } | null {
  const d = parse(iso);
  if (!d) return null;
  return {
    day: String(d.getDate()),
    month: d.toLocaleDateString('en-IN', { month: 'short' }).toUpperCase(),
    year: String(d.getFullYear()),
  };
}

export function daysUntil(iso?: string | null): number | null {
  const d = parse(iso);
  if (!d) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - today.getTime()) / 86_400_000);
}

export type Urgency = 'expired' | 'soon' | 'later';

/** Expired, due within 30 days, or later. */
export function urgency(days: number | null): Urgency | null {
  if (days == null) return null;
  if (days < 0) return 'expired';
  if (days <= 30) return 'soon';
  return 'later';
}

export function dueText(days: number): string {
  if (days < 0) return days === -1 ? 'Expired yesterday' : `Expired ${-days} days ago`;
  if (days === 0) return 'Expires today';
  if (days === 1) return 'Expires tomorrow';
  return `In ${days} days`;
}

/** Papers with an expiry from 30 days ago to 90 days ahead, soonest first. */
export function comingUp(docs: DocumentSummary[]): (DocumentSummary & { days: number })[] {
  return docs
    .map((d) => ({ ...d, days: daysUntil(d.expiry_date) }))
    .filter((d): d is DocumentSummary & { days: number } => d.days != null && d.days >= -30 && d.days <= 90)
    .sort((a, b) => a.days - b.days);
}

export const rupees = (n?: number | null) => (n == null ? null : `₹${n.toLocaleString('en-IN')}`);

/**
 * Is a lab value outside the range printed on the report?
 * Understands "70 - 100", "< 200", "> 40". Returns null when we can't tell;
 * we never invent a range ourselves.
 */
export function isOutOfRange(value: string, range?: string | null): boolean | null {
  if (!range) return null;
  const v = parseFloat(value.replace(/,/g, ''));
  if (Number.isNaN(v)) return null;
  const r = range.replace(/,/g, '').trim();
  const between = r.match(/^(-?[\d.]+)\s*(?:-|–|to)\s*(-?[\d.]+)/);
  if (between) return v < parseFloat(between[1]) || v > parseFloat(between[2]);
  const lt = r.match(/^<\s*=?\s*([\d.]+)/);
  if (lt) return v >= parseFloat(lt[1]);
  const gt = r.match(/^>\s*=?\s*([\d.]+)/);
  if (gt) return v <= parseFloat(gt[1]);
  return null;
}

export function guessMemberId(members: Member[], personName?: string | null): string | undefined {
  if (personName) {
    const n = personName.toLowerCase().replace(/^(mr|mrs|ms|smt|shri|dr)\.?\s+/, '');
    const hit = members.find((m) => n.includes(m.name.split(' ')[0].toLowerCase()));
    if (hit) return hit.id;
  }
  return members.find((m) => m.relation === 'self')?.id ?? members[0]?.id;
}

/** What the expiry date means for this kind of paper. */
export function expiryLabel(c: Category): string {
  if (c === 'warranty' || c === 'bill') return 'Warranty';
  if (c === 'insurance') return 'Policy';
  if (c === 'bank') return 'Maturity';
  return 'Validity';
}

/** "1 year 4 months left", "12 days left", "Expired 2 months ago". */
export function timeLeft(iso?: string | null): string | null {
  const days = daysUntil(iso);
  if (days == null) return null;
  const end = parse(iso)!;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const [a, b] = days >= 0 ? [now, end] : [end, now];
  let months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
  if (b.getDate() < a.getDate()) months -= 1;
  const span = (n: number) => {
    if (n < 31 || months < 1) return n === 1 ? '1 day' : `${n} days`;
    const y = Math.floor(months / 12);
    const m = months % 12;
    const parts = [y ? (y === 1 ? '1 year' : `${y} years`) : null, m ? (m === 1 ? '1 month' : `${m} months`) : null];
    return parts.filter(Boolean).join(' ');
  };
  if (days === 0) return 'Ends today';
  return days > 0 ? `${span(days)} left` : `Ended ${span(-days)} ago`;
}
