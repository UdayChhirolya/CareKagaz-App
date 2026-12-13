import { router, useLocalSearchParams } from 'expo-router';
import { ArrowUp, Mic, Sparkles, Square } from '@/components/icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AnswerCard } from '@/components/Answer';
import { DocThumb } from '@/components/paper';
import { Header, MAX_WIDTH } from '@/components/Screen';
import { AppText, Banner, Card, Group, Row, SectionTitle, tap } from '@/components/ui';
import { askPapers, isOffline, type AnswerChoice, type AnswerFact, type DocumentSummary } from '@/lib/api';
import { cleanAnswer, offlineAnswer, quickMatches } from '@/lib/ask';
import { useT } from '@/lib/i18n';
import { categoryMeta, formatDate, memberLabel } from '@/lib/documents';
import { useDraft } from '@/lib/drafts';
import { useAppData } from '@/lib/store';
import { useUserFolders } from '@/lib/userFolders';
import { speak, stopSpeaking } from '@/lib/speak';
import { useVoiceQuestion } from '@/lib/voice';
import { elevation, font, radius, space, useColors } from '@/theme';

type Turn = {
  q: string;
  answer?: string;
  facts?: AnswerFact[];
  choices?: AnswerChoice[];
  chosen?: string;
  documents?: DocumentSummary[];
  error?: string;
  saved?: boolean;
};

/** What gets read aloud: the answer, then each detail. */
const spoken = (t: Turn) => [cleanAnswer(t.answer ?? ''), ...(t.facts ?? []).map((f) => `${f.label}: ${f.value}.`)].join(' ');

export default function Ask() {
  const c = useColors();
  const { memberById, members, documents, reminderTime, refreshDocuments, refresh } = useAppData();
  const own = useUserFolders();
  const { t, lang } = useT();
  const { q: initial, voice: startVoice } = useLocalSearchParams<{ q?: string; voice?: string }>();
  // Half-typed questions are kept, so going back by mistake loses nothing.
  const [text, setText, clearText] = useDraft('ask', !initial);

  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const started = useRef(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState<number | null>(null);
  const onHeard = useCallback((q: string) => sendRef.current(q, true), []);
  const voice = useVoiceQuestion(onHeard, setVoiceError);
  const sendRef = useRef<(q: string, aloud?: boolean) => void>(() => {});

  useEffect(() => {
    return () => stopSpeaking();
  }, []);

  function toggleSpeak(i: number, t: Turn) {
    if (speaking === i) {
      stopSpeaking();
      setSpeaking(null);
      return;
    }
    setSpeaking(i);
    speak(spoken(t), () => setSpeaking((s) => (s === i ? null : s)), lang);
  }
  useEffect(() => {
    if (initial && !started.current) {
      started.current = true;
      send(initial);
    }
  }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (startVoice && !started.current) {
      started.current = true;
      voice.start();
    }
  }, [startVoice]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (id: string) => memberById(id)?.name ?? '';
  const matches = text.trim().length > 2 ? quickMatches(documents, text, nameOf) : [];

  sendRef.current = (q: string, aloud?: boolean) => send(q, aloud);
  const toggleVoice = () => {
    tap();
    setVoiceError(null);
    if (voice.state === 'listening') voice.stop();
    else if (voice.state === 'idle') {
      stopSpeaking();
      setSpeaking(null);
      voice.start();
    }
  };

  /** Ask. `aloud`: the question was spoken, so the answer is spoken back. */
  async function send(q = text, aloud = false) {
    const question = q.trim();
    if (question.length < 2 || busy) return;
    tap();
    clearText();
    setBusy(true);
    const index = turns.length;
    const previous = turns
      .filter((t) => t.answer)
      .map((t) => ({ question: t.q, answer: [t.answer, ...(t.facts ?? []).map((f) => `${f.label}: ${f.value}`)].join('\n').slice(0, 2000) }));
    setTurns((t) => [...t, { q: question }]);
    let next: Partial<Turn>;
    try {
      const r = await askPapers(question, previous, { language: lang, reminderTime });
      next = { answer: r.answer, facts: r.facts ?? [], choices: r.choices ?? [], documents: r.documents, saved: r.saved };
      if (r.saved) {
        // A note was filed: show it in Categories (and the emergency card) right away.
        refreshDocuments();
        refresh();
      }
      // "Loan papers go to Loan Documents": the folder (maybe new) and its rule show at once.
      if (r.rule_saved) own.reload();
      if (aloud) {
        setSpeaking(index);
        speak(spoken({ q: question, ...next }), () => setSpeaking((s) => (s === index ? null : s)), lang);
      }
    } catch (e) {
      next = isOffline(e)
        ? offlineAnswer(documents, question, nameOf)
        : { error: e instanceof Error ? e.message : 'Could not get an answer. Please try again.' };
    }
    setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, ...next } : x)));
    setBusy(false);
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          ref={scroll}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}>
          <View style={styles.column}>
            <Header title={t('ask.title')} back />

            {matches.length > 0 && (
              <>
                <SectionTitle title={t('ask.matching')} />
                <Group style={{ marginBottom: space.xxl }}>
                  {matches.map((d) => (
                    <Row
                      key={d.id}
                      onPress={() => router.push(`/document/${d.id}`)}
                      leading={<DocThumb doc={d} />}
                      title={d.title}
                      subtitle={[memberLabel(memberById(d.member_id)), categoryMeta[d.category]?.label, d.expiry_date ? `Valid till ${formatDate(d.expiry_date)}` : formatDate(d.document_date)]
                        .filter(Boolean)
                        .join(' · ')}
                    />
                  ))}
                </Group>
              </>
            )}

            {voice.state !== 'idle' ? (
              <Card style={styles.listening} level={2}>
                <View style={[styles.micBig, { backgroundColor: voice.state === 'listening' ? c.danger : c.primary }]}>
                  {voice.state === 'listening' ? <Mic size={26} color="#FFFFFF" /> : <ActivityIndicator color="#FFFFFF" />}
                </View>
                <AppText variant="heading" style={{ marginTop: space.md }}>
                  {voice.state === 'listening' ? t('ask.listening') : t('ask.understanding')}
                </AppText>
                <AppText color={c.textMuted} style={{ textAlign: 'center', marginTop: space.xs }}>
                  {voice.state === 'listening' ? t('ask.listenHint') : t('ask.oneMoment')}
                </AppText>
              </Card>
            ) : null}
            {voiceError ? (
              <View style={{ marginBottom: space.xl }}>
                <Banner text={voiceError} />
              </View>
            ) : null}

            {turns.length === 0 && matches.length === 0 && voice.state === 'idle' && (
              <View style={styles.empty}>
                <View style={[styles.emptyMark, { backgroundColor: c.goldSoft }]}>
                  <Sparkles size={22} color={c.gold} />
                </View>
                <AppText variant="title" style={{ textAlign: 'center', marginTop: space.lg }}>
                  {t('ask.hello')}
                </AppText>
                <AppText color={c.textMuted} style={{ textAlign: 'center', marginTop: space.sm, maxWidth: 300 }}>
                  {t('ask.helloSub')}
                </AppText>
              </View>
            )}

            {turns.map((turn, i) => (
              <View key={i} style={{ marginBottom: space.xxl }}>
                <View style={[styles.question, { backgroundColor: c.primary }]}>
                  <AppText color={c.onPrimary}>{turn.q}</AppText>
                </View>

                {turn.answer == null && !turn.error ? (
                  <View style={styles.thinking}>
                    <ActivityIndicator color={c.primary} />
                    <AppText color={c.textMuted}>{t('ask.thinking')}</AppText>
                  </View>
                ) : null}

                {turn.error ? (
                  <View style={{ marginTop: space.md }}>
                    <Banner text={turn.error} action={t('ask.tryAgain')} onAction={() => send(turn.q)} />
                  </View>
                ) : null}

                {turn.answer ? (
                  <AnswerCard
                    answer={turn.answer}
                    facts={turn.facts}
                    choices={turn.choices}
                    chosen={turn.chosen}
                    saved={turn.saved}
                    speaking={speaking === i}
                    onSpeak={() => toggleSpeak(i, turn)}
                    onChoose={(ch) => {
                      setTurns((all) => all.map((x, j) => (j === i ? { ...x, chosen: ch.question } : x)));
                      send(ch.question);
                    }}
                  />
                ) : null}

                {turn.documents?.length ? (
                  <Group style={{ marginTop: space.lg }}>
                    {turn.documents.map((d) => (
                      <Row
                        key={d.id}
                        onPress={() => router.push(`/document/${d.id}`)}
                        leading={<DocThumb doc={d} />}
                        title={d.title}
                        subtitle={[
                          members.length > 1 ? memberLabel(memberById(d.member_id)) : null,
                          categoryMeta[d.category]?.label,
                          d.expiry_date ? `Valid till ${formatDate(d.expiry_date)}` : formatDate(d.document_date),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      />
                    ))}
                  </Group>
                ) : null}
              </View>
            ))}
          </View>
        </ScrollView>

        <View style={[styles.bar, { borderTopColor: c.border, backgroundColor: c.bg }]}>
          <View style={[styles.column, styles.inputRow, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 1)]}>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={t('ask.placeholder')}
              placeholderTextColor={c.textFaint}
              selectionColor={c.primary}
              style={[styles.input, { color: c.text }]}
              onSubmitEditing={() => send()}
              returnKeyType="send"
              autoFocus={Platform.OS === 'web'}
              maxLength={500}
              accessibilityLabel="Your question"
            />
            {text.trim().length >= 2 ? (
              <Pressable
                onPress={() => send()}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="Ask"
                style={[styles.send, { backgroundColor: c.primary, opacity: busy ? 0.35 : 1 }]}>
                <ArrowUp size={20} color={c.onPrimary} strokeWidth={2.4} />
              </Pressable>
            ) : (
              <Pressable
                onPress={toggleVoice}
                disabled={busy || voice.state === 'thinking'}
                accessibilityRole="button"
                accessibilityLabel={voice.state === 'listening' ? 'Stop and ask' : 'Ask by voice'}
                style={[styles.send, { backgroundColor: voice.state === 'listening' ? c.danger : c.primary, opacity: busy ? 0.35 : 1 }]}>
                {voice.state === 'listening' ? <Square size={16} color="#FFFFFF" fill="#FFFFFF" /> : <Mic size={20} color={c.onPrimary} />}
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: 'center', paddingTop: '22%' as unknown as number, paddingHorizontal: space.lg },
  emptyMark: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  scroll: { paddingHorizontal: space.xl, paddingTop: space.lg, paddingBottom: space.xxl },
  column: { width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' },
  question: { alignSelf: 'flex-end', maxWidth: '85%', paddingHorizontal: space.lg, paddingVertical: space.md, borderRadius: radius.lg, borderBottomRightRadius: 6 },
  thinking: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.md },
  bar: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.xl, paddingVertical: space.md },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, paddingLeft: space.lg, paddingRight: 5, minHeight: 54 },
  listening: { alignItems: 'center', paddingVertical: space.xxl, marginBottom: space.xxl },
  micBig: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, fontFamily: font.regular, fontSize: 16, paddingVertical: space.md, outlineStyle: 'none' } as object,
  send: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
