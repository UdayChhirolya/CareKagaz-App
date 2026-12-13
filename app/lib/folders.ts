// The main categories people see. The AI files every upload under a detailed
// kind (lab report, bill, ID...); each kind belongs to exactly one of these,
// so a document always lands in one place without anyone choosing.
// People can also make their own folders; a document moved into one shows
// there instead of in its category.
import { Car, FileText, Folder as FolderIcon, HeartPulse, IdCard, Landmark, ReceiptIndianRupee, ShieldPlus, type LucideIcon } from '@/components/icons';

import type { Category, DocumentSummary, UserFolder } from './api';

export type Folder = {
  key: string;
  title: string;
  /** one line under the title */
  hint: string;
  icon: LucideIcon;
  /** category whose colour the tile borrows */
  tint: string;
  kinds: Category[];
  match: (d: DocumentSummary) => boolean;
  /** the user's own folder (its id), not one of the fixed categories */
  own?: string;
};

const group = (key: string, title: string, hint: string, icon: LucideIcon, tint: string, kinds: Category[]): Folder => ({
  key,
  title,
  hint,
  icon,
  tint,
  kinds,
  match: (d) => kinds.includes(d.category),
});

const folders: Folder[] = [
  group('medical', 'Medical', 'Reports, prescriptions', HeartPulse, 'lab_report', ['lab_report', 'prescription', 'medical_other']),
  group('bills', 'Bills & warranty', 'Purchases, receipts', ReceiptIndianRupee, 'bill', ['bill', 'warranty']),
  group('insurance', 'Insurance', 'Health, car, life', ShieldPlus, 'insurance', ['insurance']),
  group('personal', 'Personal', 'IDs, certificates, resume', IdCard, 'identity', ['identity', 'education', 'work']),
  group('money', 'Bank & money', 'Passbooks, statements', Landmark, 'bank', ['bank']),
  group('home', 'Home & vehicle', 'Property, RC, land', Car, 'property', ['property', 'vehicle']),
  group('other', 'Other', 'Everything else', FileText, 'other', ['other']),
];

export const ownKey = (id: string) => `own:${id}`;

const ownFolder = (f: UserFolder): Folder => ({
  key: ownKey(f.id),
  title: f.name,
  hint: '',
  icon: FolderIcon,
  tint: 'other',
  kinds: [],
  match: (d) => d.folder === f.id,
  own: f.id,
});

/** The fixed categories leave out documents that sit in one of your folders. */
function withOwn(own: UserFolder[]): Folder[] {
  const ids = new Set(own.map((f) => f.id));
  const inOwn = (d: DocumentSummary) => !!d.folder && ids.has(d.folder);
  return [...folders.map((f) => ({ ...f, match: (d: DocumentSummary) => !inOwn(d) && f.match(d) })), ...own.map(ownFolder)];
}

export const folderByKey = (key?: string | null, own: UserFolder[] = []) => withOwn(own).find((f) => f.key === key);

/** Which main category a detailed kind belongs to. */
export const folderOf = (c: Category) => folders.find((f) => f.kinds.includes(c)) ?? folders[folders.length - 1];

/** Every category, then your own folders, with counts. "Other" only shows when it has something. */
export function folderCounts(docs: DocumentSummary[], own: UserFolder[] = []) {
  return withOwn(own)
    .map((f) => ({ ...f, count: docs.filter(f.match).length }))
    .filter((f) => f.key !== 'other' || f.count > 0);
}
