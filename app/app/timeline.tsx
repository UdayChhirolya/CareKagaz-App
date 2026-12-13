import { router } from 'expo-router';
import { Bell, CalendarDays, CalendarX2 } from '@/components/icons';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { DateBlock } from '@/components/paper';
import { EmptyState, Header, Screen } from '@/components/Screen';
import { AppText, Group, Row } from '@/components/ui';
import type { DocumentSummary } from '@/lib/api';
import { daysUntil, expiryLabel, memberLabel } from '@/lib/documents';
import { describe, toIso, upcoming } from '@/lib/reminders';
import { useAppData } from '@/lib/store';
import { font, space, useColors } from '@/theme';

type Event = { key: string; date: string; doc: DocumentSummary; kind: 'end' | 'reminder'; text: string };

const DAYS_AHEAD = 365;

/** Every end date and reminder for the next 12 months, month by month. */
export default function Timeline() {
  const c = useColors();
  const { documents, memberById, members } = useAppData();

  const months = useMemo(() => {
    const now = new Date();
    const limit = new Date();
    limit.setDate(limit.getDate() + DAYS_AHEAD);
    const events: Event[] = [];
    for (const d of documents) {
      const n = daysUntil(d.expiry_date);
      if (n != null && n >= 0 && n <= DAYS_AHEAD) {
        events.push({ key: `${d.id}-end`, date: d.expiry_date!, doc: d, kind: 'end', text: `${expiryLabel(d.category)} ends` });
      }
      for (const r of d.reminders ?? []) {
        for (const o of upcoming(r, d, now, 12)) {
          if (o.fireAt > limit) break;
          events.push({ key: `${d.id}-${r.id}-${o.fireAt.getTime()}`, date: toIso(o.fireAt), doc: d, kind: 'reminder', text: r.label || describe(r) });
        }
      }
    }
    events.sort((a, b) => a.date.localeCompare(b.date));
    const groups: { title: string; events: Event[] }[] = [];
    for (const e of events) {
      const title = new Date(`${e.date}T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
      const g = groups[groups.length - 1];
      if (g?.title === title) g.events.push(e);
      else groups.push({ title, events: [e] });
    }
    return groups;
  }, [documents]);

  return (
    <Screen>
      <Header title="Timeline" back subtitle="End dates and reminders for the next 12 months." />
      {months.length === 0 ? (
        <EmptyState
          icon={CalendarX2}
          title="Nothing in the next year"
          body="When a warranty, policy or ID is going to end, or you set a reminder, it shows up here."
        />
      ) : (
        months.map((m, i) => (
          <View key={m.title} style={{ marginTop: i ? space.xxxl : 0 }}>
            <View style={styles.month}>
              <CalendarDays size={16} color={c.gold} />
              <AppText variant="section" color={c.textMuted}>
                {m.title}
              </AppText>
              <View style={[styles.line, { backgroundColor: c.border }]} />
            </View>
            <Group>
              {m.events.map((e) => (
                <Row
                  key={e.key}
                  onPress={() => router.push(`/document/${e.doc.id}`)}
                  leading={<DateBlock iso={e.date} days={daysUntil(e.date)} />}
                  title={e.doc.title}
                  subtitle={[members.length > 1 ? memberLabel(memberById(e.doc.member_id)) : null, e.text].filter(Boolean).join(' · ')}
                  trailing={e.kind === 'reminder' ? <Bell size={16} color={c.primary} /> : <AppText variant="caption" color={c.warning} style={{ fontFamily: font.semibold }}>Ends</AppText>}
                  chevron={false}
                />
              ))}
            </Group>
          </View>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  month: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.md },
  line: { flex: 1, height: StyleSheet.hairlineWidth },
});
