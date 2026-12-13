// Vault check: a short list of what would make the family's vault complete,
// and a score for how much of it is already done. Worked out on the phone from
// what is already loaded; nothing is sent anywhere.
import type { DocumentSummary, Member } from './api';
import { comingUp } from './documents';
import type { T } from './i18n';

export type CheckItem = {
  key: string;
  title: string;
  detail: string;
  tone: 'danger' | 'warning' | 'neutral';
  /** where tapping it goes */
  href: string;
};

export type Checkup = { score: number; done: number; total: number; todo: CheckItem[] };

/** skipped: suggestions the person marked "not needed"; they don't count either way. */
export function vaultCheck(documents: DocumentSummary[], members: Member[], t: T, skipped: string[] = []): Checkup {
  let total = 0;
  let done = 0;
  const todo: CheckItem[] = [];
  const pass = (ok: boolean, item: () => CheckItem) => {
    if (skipped.includes(item().key)) return;
    total += 1;
    if (ok) done += 1;
    else todo.push(item());
  };

  // Things that end soon should have a reminder; ended ones need renewing.
  for (const d of comingUp(documents)) {
    if (d.days < 0) {
      pass(false, () => ({
        key: `ended-${d.id}`,
        title: t('check.ended', { title: d.title }),
        detail: t('check.endedSub'),
        tone: 'danger',
        href: `/document/${d.id}`,
      }));
    } else {
      pass(!!d.reminders?.length, () => ({
        key: `remind-${d.id}`,
        title: t('check.remind', { title: d.title }),
        detail: d.days === 0 ? t('home.endsToday') : t('home.endsIn', { n: d.days }),
        tone: d.days <= 30 ? 'warning' : 'neutral',
        href: `/document/${d.id}/reminder`,
      }));
    }
  }

  // One suggestion per topic for the whole family, never one per person.
  const self = members.find((m) => m.relation === 'self') ?? members[0];
  const noBlood = members.filter((m) => !m.info?.blood_group);
  if (members.length) {
    pass(!noBlood.length, () => ({
      key: 'blood',
      title: t('check.bloodAll'),
      detail: members.length > 1 ? t('check.bloodMany', { n: noBlood.length }) : t('check.bloodSub'),
      tone: 'neutral',
      href: `/member/${(noBlood[0] ?? self).id}`,
    }));
    pass(members.some((m) => !!m.info?.contact_name), () => ({
      key: 'contact',
      title: t('check.contactAll'),
      detail: t('check.contactSub'),
      tone: 'neutral',
      href: `/member/${self.id}`,
    }));
  }
  const noDocs = members.filter((m) => !documents.some((d) => d.member_id === m.id));
  if (members.length > 1) {
    pass(!noDocs.length, () => ({
      key: 'people',
      title: t('check.everyone'),
      detail: t('check.everyoneSub', { n: noDocs.length }),
      tone: 'neutral',
      href: '/scan',
    }));
  }

  pass(
    documents.some((d) => d.category === 'insurance'),
    () => ({ key: 'insurance', title: t('check.insurance'), detail: t('check.insuranceSub'), tone: 'neutral', href: '/scan' }),
  );
  pass(
    documents.some((d) => d.category === 'identity'),
    () => ({ key: 'identity', title: t('check.identity'), detail: t('check.identitySub'), tone: 'neutral', href: '/scan' }),
  );

  const order = { danger: 0, warning: 1, neutral: 2 } as const;
  todo.sort((a, b) => order[a.tone] - order[b.tone]);
  return { score: total ? Math.round((done / total) * 100) : 100, done, total, todo };
}
