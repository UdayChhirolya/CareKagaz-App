import * as Clipboard from 'expo-clipboard';
import { Check, ChevronRight, CircleCheck, Copy, Sparkles, Square, Volume2 } from '@/components/icons';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, done, tap } from '@/components/ui';
import type { AnswerChoice, AnswerFact } from '@/lib/api';
import { cleanAnswer } from '@/lib/ask';
import { useT } from '@/lib/i18n';
import { elevation, font, radius, space, useColors } from '@/theme';

/**
 * One answer: calm prose, the exact details in a ledger you can copy from,
 * and when the question could mean several documents, a choice to tap.
 */
export function AnswerCard({
  answer,
  facts = [],
  choices = [],
  speaking,
  onSpeak,
  onChoose,
  chosen,
  saved,
}: {
  answer: string;
  facts?: AnswerFact[];
  choices?: AnswerChoice[];
  speaking: boolean;
  onSpeak: () => void;
  onChoose: (c: AnswerChoice) => void;
  chosen?: string;
  /** the message was something to keep, and it was filed */
  saved?: boolean;
}) {
  const c = useColors();
  const { t } = useT();
  const text = cleanAnswer(answer);
  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 1)]}>
      <View style={styles.head}>
        <View style={[styles.mark, { backgroundColor: saved ? c.primarySoft : c.goldSoft }]}>
          {saved ? <CircleCheck size={14} color={c.primary} /> : <Sparkles size={13} color={c.gold} />}
        </View>
        <AppText variant="section" color={saved ? c.primary : c.gold} style={{ flex: 1 }}>
          {saved ? t('ask.saved') : 'CareKagaz'}
        </AppText>
        <Pressable
          onPress={() => {
            tap();
            onSpeak();
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={speaking ? 'Stop reading' : 'Read the answer aloud'}
          style={({ pressed }) => [styles.speak, { backgroundColor: speaking ? c.primary : c.inset }, pressed && { opacity: 0.7 }]}>
          {speaking ? <Square size={11} color={c.onPrimary} fill={c.onPrimary} /> : <Volume2 size={15} color={c.textMuted} />}
          <AppText variant="caption" color={speaking ? c.onPrimary : c.textMuted} style={{ fontFamily: font.medium }}>
            {speaking ? t('ask.stop') : t('ask.listen')}
          </AppText>
        </Pressable>
      </View>

      <AppText style={styles.prose} selectable>
        {text}
      </AppText>

      {facts.length ? (
        <View style={[styles.ledger, { borderColor: c.border, backgroundColor: c.bg }]}>
          {facts.map((f, i) => (
            <Fact key={`${f.label}${i}`} fact={f} first={i === 0} />
          ))}
        </View>
      ) : null}

      {choices.length ? (
        <View style={{ marginTop: space.lg }}>
          <AppText variant="section" color={c.textFaint} style={{ marginBottom: space.sm }}>
            {t('ask.chooseOne')}
          </AppText>
          <View style={styles.choices}>
            {choices.map((ch) => {
              const on = chosen === ch.question;
              return (
                <Pressable
                  key={ch.question}
                  onPress={() => {
                    tap();
                    onChoose(ch);
                  }}
                  disabled={!!chosen}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on, disabled: !!chosen }}
                  style={({ pressed }) => [
                    styles.choice,
                    { borderColor: on ? c.gold : c.border, backgroundColor: on ? c.goldSoft : pressed ? c.inset : c.surface },
                    chosen && !on && { opacity: 0.45 },
                  ]}>
                  <AppText variant="label" color={c.text} style={{ fontFamily: font.semibold }}>
                    {ch.label}
                  </AppText>
                  {on ? <Check size={15} color={c.gold} /> : <ChevronRight size={15} color={c.textFaint} />}
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** One label/value line. Values like an IFSC code copy with one tap. */
function Fact({ fact, first }: { fact: AnswerFact; first: boolean }) {
  const c = useColors();
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const value = cleanAnswer(fact.value);
  return (
    <Pressable
      onPress={async () => {
        await Clipboard.setStringAsync(value);
        done();
        setCopied(true);
      }}
      accessibilityRole="button"
      accessibilityLabel={`${fact.label}: ${value}`}
      accessibilityHint="Copies it"
      style={({ pressed }) => [styles.fact, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }, pressed && { backgroundColor: c.inset }]}>
      <View style={{ flex: 1 }}>
        <AppText variant="caption" color={c.textMuted}>
          {cleanAnswer(fact.label)}
        </AppText>
        <AppText style={styles.value} tabular selectable>
          {value}
        </AppText>
      </View>
      {copied ? (
        <View style={styles.copied}>
          <Check size={14} color={c.primary} />
          <AppText variant="caption" color={c.primary} style={{ fontFamily: font.medium }}>
            {t('ask.copied')}
          </AppText>
        </View>
      ) : (
        <Copy size={15} color={c.textFaint} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: space.md, padding: space.lg, paddingTop: space.md, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.sm },
  mark: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  speak: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 12, borderRadius: radius.pill },
  prose: { fontFamily: font.regular, fontSize: 16.5, lineHeight: 26, letterSpacing: -0.1 },
  ledger: { marginTop: space.lg, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  fact: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.md },
  value: { fontFamily: font.semibold, fontSize: 16, lineHeight: 22, marginTop: 2 },
  copied: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: space.lg, borderRadius: radius.pill, borderWidth: 1 },
});
