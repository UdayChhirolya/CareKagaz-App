import { router } from 'expo-router';
import { Bell, BellPlus } from '@/components/icons';
import { useState } from 'react';
import { View } from 'react-native';

import { DateBlock, DocThumb } from '@/components/paper';
import { EmptyState, Header, Screen } from '@/components/Screen';
import { AppText, bump, Group, Row, SectionTitle, Tag } from '@/components/ui';
import { daysUntil, formatDate, memberLabel } from '@/lib/documents';
import { allReminders, channelsText, describe } from '@/lib/reminders';
import { useT } from '@/lib/i18n';
import { useAppData } from '@/lib/store';
import { space, useColors } from '@/theme';

export default function Reminders() {
  const c = useColors();
  const { t } = useT();
  const { documents, memberById, refresh } = useAppData();
  const [pulling, setPulling] = useState(false);
  const all = allReminders(documents);
  const active = all.filter((r) => r.next);
  const done = all.filter((r) => !r.next);
  const suggest = documents
    .filter((d) => !d.reminders?.length && (daysUntil(d.expiry_date) ?? -1) > 0)
    .sort((a, b) => (a.expiry_date ?? '').localeCompare(b.expiry_date ?? ''))
    .slice(0, 5);

  return (
    <Screen
      onRefresh={async () => {
        setPulling(true);
        await refresh();
        setPulling(false);
        bump();
      }}
      refreshing={pulling}>
      <Header title={t('rem.title')} subtitle={t('rem.sub')} />

      {all.length === 0 && (
        <EmptyState
          icon={Bell}
          title={t('rem.emptyTitle')}
          body={t('rem.emptyBody')}
        />
      )}

      {active.length > 0 && (
        <Group>
          {active.map(({ key, doc, reminder, next }) => (
            <Row
              key={key}
              onPress={() => router.push({ pathname: '/document/[id]/reminder', params: { id: doc.id, rid: reminder.id } })}
              leading={<DateBlock iso={next!.fireAt.toISOString().slice(0, 10)} days={daysUntil(next!.fireAt.toISOString().slice(0, 10))} />}
              title={doc.title}
              subtitle={[reminder.label, describe(reminder), channelsText(reminder), memberLabel(memberById(doc.member_id))]
                .filter(Boolean)
                .join(' · ')}
              numberOfLines={2}
            />
          ))}
        </Group>
      )}

      {suggest.length > 0 && (
        <>
          <SectionTitle title={t('rem.withEnd')} style={{ marginTop: space.xxxl }} />
          <AppText variant="caption" color={c.textMuted} style={{ marginTop: -space.sm, marginBottom: space.md }}>
            Tap one to set a reminder before it ends.
          </AppText>
          <Group>
            {suggest.map((d) => (
              <Row
                key={d.id}
                onPress={() => router.push({ pathname: '/document/[id]/reminder', params: { id: d.id } })}
                leading={<DocThumb doc={d} />}
                title={d.title}
                subtitle={`${t('rem.ends', { date: formatDate(d.expiry_date) ?? '' })} · ${memberLabel(memberById(d.member_id))}`}
                trailing={<BellPlus size={20} color={c.primary} />}
                chevron={false}
              />
            ))}
          </Group>
        </>
      )}

      {done.length > 0 && (
        <>
          <SectionTitle title={t('rem.finished')} style={{ marginTop: space.xxxl }} />
          <Group>
            {done.map(({ key, doc, reminder }) => (
              <Row
                key={key}
                onPress={() => router.push({ pathname: '/document/[id]/reminder', params: { id: doc.id, rid: reminder.id } })}
                title={doc.title}
                subtitle={describe(reminder)}
                trailing={<Tag label={t('rem.done')} />}
              />
            ))}
          </Group>
        </>
      )}
      <View style={{ height: space.xl }} />
    </Screen>
  );
}
