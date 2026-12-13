import { router, useFocusEffect } from 'expo-router';
import { Eye, MessageCircleQuestion, Trash2, X } from '@/components/icons';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, View } from 'react-native';

import { DocThumb } from '@/components/paper';
import { EmptyState, Header, Screen } from '@/components/Screen';
import { AppText, Banner, Group, IconButton, Row, tap, warn } from '@/components/ui';
import { deleteHistoryItem, type HistoryItem } from '@/lib/api';
import { cleanAnswer } from '@/lib/ask';
import { memberLabel } from '@/lib/documents';
import { clearAllHistory, clearViewed, forgetQuestion, loadQuestions, loadViewed, when, type Viewed } from '@/lib/history';
import { useAppData } from '@/lib/store';
import { elevation, font, radius, space, useColors } from '@/theme';

type Tab = 'questions' | 'viewed';

function ask(title: string, body: string, ok: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${body}`));
  return new Promise((resolve) =>
    Alert.alert(title, body, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: ok, style: 'destructive', onPress: () => resolve(true) },
    ]),
  );
}

/** Everything you asked, and the documents you opened. */
export default function History() {
  const c = useColors();
  const { memberById } = useAppData();
  const [tab, setTab] = useState<Tab>('questions');
  const [questions, setQuestions] = useState<HistoryItem[] | null>(null);
  const [viewed, setViewed] = useState<Viewed[]>([]);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);

  const load = useCallback(async () => {
    const [q, v] = await Promise.all([loadQuestions(), loadViewed()]);
    setQuestions(q.items);
    setOffline(q.offline);
    setViewed(v);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  async function removeOne(id: string) {
    tap();
    const before = questions;
    setQuestions((l) => (l ?? []).filter((q) => q.id !== id));
    try {
      await deleteHistoryItem(id);
      forgetQuestion(id);
    } catch (e) {
      setQuestions(before);
      setError(e instanceof Error ? e.message : 'Could not remove it. Please try again.');
    }
  }

  async function clearTab() {
    if (tab === 'viewed') {
      if (!viewed.length || !(await ask('Clear opened documents?', 'The list of documents you opened on this device will be cleared.', 'Clear'))) return;
      await clearViewed();
      warn();
      setViewed([]);
      return;
    }
    if (!questions?.length) return;
    if (!(await ask('Clear all history?', 'Every question and answer, and the list of opened documents, will be cleared on all your devices. Your documents stay safe.', 'Clear all'))) return;
    try {
      await clearAllHistory();
      warn();
      setQuestions([]);
      setViewed([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not clear history. Please try again.');
    }
  }

  const empty = tab === 'questions' ? questions?.length === 0 : viewed.length === 0;
  const hasItems = tab === 'questions' ? !!questions?.length : viewed.length > 0;

  return (
    <Screen
      onRefresh={async () => {
        setPulling(true);
        await load();
        setPulling(false);
      }}
      refreshing={pulling}>
      <Header
        title="History"
        back
        subtitle="What you asked, and the documents you opened."
        right={hasItems ? <IconButton icon={Trash2} label={tab === 'questions' ? 'Clear all history' : 'Clear opened documents'} onPress={clearTab} /> : undefined}
      />

      <View style={[styles.segment, { backgroundColor: c.inset }]}>
        {(
          [
            ['questions', 'Questions', MessageCircleQuestion, questions?.length ?? 0],
            ['viewed', 'Opened', Eye, viewed.length],
          ] as const
        ).map(([key, label, Icon, n]) => {
          const on = tab === key;
          return (
            <Pressable
              key={key}
              onPress={() => {
                tap();
                setTab(key);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={[styles.segItem, on && [{ backgroundColor: c.surface }, styles.segOn]]}>
              <Icon size={17} color={on ? c.primary : c.textMuted} />
              <AppText variant="label" color={on ? c.text : c.textMuted} style={on ? { fontFamily: font.semibold } : undefined}>
                {label}
                {n ? ` · ${n}` : ''}
              </AppText>
            </Pressable>
          );
        })}
      </View>

      {offline && tab === 'questions' ? (
        <View style={{ marginTop: space.lg }}>
          <Banner tone="neutral" text="You're offline. Showing the history saved on this device." />
        </View>
      ) : null}
      {error ? (
        <View style={{ marginTop: space.lg }}>
          <Banner text={error} />
        </View>
      ) : null}

      <View style={{ marginTop: space.xl }}>
        {tab === 'questions' && questions === null ? <ActivityIndicator color={c.primary} style={{ marginTop: space.huge }} /> : null}

        {empty ? (
          tab === 'questions' ? (
            <EmptyState
              icon={MessageCircleQuestion}
              title="No questions yet"
              body="Questions you ask about your documents, and their answers, will show here."
              action="Ask a question"
              onAction={() => router.push('/ask')}
            />
          ) : (
            <EmptyState icon={Eye} title="Nothing opened yet" body="Documents you open will show here, newest first." />
          )
        ) : null}

        {tab === 'questions' && questions?.length ? (
          <View style={{ gap: space.md }}>
            {questions.map((q) => {
              const expanded = open === q.id;
              return (
                <View key={q.id} style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 1)]}>
                  <View style={styles.cardTop}>
                    <Pressable
                      onPress={() => {
                        tap();
                        setOpen(expanded ? null : q.id);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ expanded }}
                      accessibilityHint={expanded ? 'Shows less' : 'Shows the full answer'}
                      style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.7 }]}>
                      <AppText variant="bodyStrong">{q.question}</AppText>
                      <AppText color={c.textMuted} numberOfLines={expanded ? undefined : 2} style={{ marginTop: space.xs }}>
                        {cleanAnswer(q.answer)}
                      </AppText>
                      {expanded && q.facts?.length ? (
                        <View style={[styles.facts, { borderColor: c.border }]}>
                          {q.facts.map((f, i) => (
                            <View key={`${f.label}${i}`} style={styles.fact}>
                              <AppText variant="caption" color={c.textMuted} style={{ flex: 1 }}>
                                {f.label}
                              </AppText>
                              <AppText variant="label" style={{ fontFamily: font.semibold, flexShrink: 1, textAlign: 'right' }} selectable>
                                {cleanAnswer(f.value)}
                              </AppText>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </Pressable>
                    <Pressable onPress={() => removeOne(q.id)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove from history">
                      <X size={18} color={c.textFaint} />
                    </Pressable>
                  </View>
                  {expanded && q.documents.length ? (
                    <View style={styles.docs}>
                      {q.documents.map((d) => (
                        <Pressable
                          key={d.id}
                          onPress={() => router.push(`/document/${d.id}`)}
                          accessibilityRole="link"
                          style={({ pressed }) => [styles.docChip, { backgroundColor: pressed ? c.insetPressed : c.primarySoft }]}>
                          <AppText variant="caption" color={c.onPrimarySoft} style={{ fontFamily: font.semibold }} numberOfLines={1}>
                            {d.title}
                          </AppText>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                  <AppText variant="caption" color={c.textFaint} style={{ marginTop: space.sm }}>
                    {when(q.asked_at)}
                    {!expanded && q.documents.length ? ` · ${q.documents.length} ${q.documents.length === 1 ? 'document' : 'documents'}` : ''}
                  </AppText>
                </View>
              );
            })}
          </View>
        ) : null}

        {tab === 'viewed' && viewed.length ? (
          <Group>
            {viewed.map((v) => (
              <Row
                key={v.id}
                onPress={() => router.push(`/document/${v.id}`)}
                leading={<DocThumb doc={v} />}
                title={v.title}
                subtitle={[memberLabel(memberById(v.member_id)), when(v.viewed_at)].filter(Boolean).join(' · ')}
              />
            ))}
          </Group>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  segment: { flexDirection: 'row', padding: 4, borderRadius: radius.md, gap: 4 },
  segItem: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, height: 42, borderRadius: radius.md - 4 },
  segOn: { boxShadow: '0px 1px 4px rgba(0,0,0,0.08)' },
  card: { padding: space.lg, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  facts: { marginTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.sm, gap: space.sm },
  fact: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
  docs: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md },
  docChip: { paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill, maxWidth: '100%' },
});
