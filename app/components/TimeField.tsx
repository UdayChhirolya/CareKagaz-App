import { Check, Clock, Minus, Plus } from '@/components/icons';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Button, tap } from '@/components/ui';
import { useT } from '@/lib/i18n';
import { timeText } from '@/lib/reminders';
import { font, radius, space, useColors } from '@/theme';

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
const QUICK = ['08:00', '09:00', '12:00', '18:00', '21:00'];

const split = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return { h12: h % 12 === 0 ? 12 : h % 12, m, pm: h >= 12 };
};
const join = (h12: number, m: number, pm: boolean) =>
  `${String((h12 % 12) + (pm ? 12 : 0)).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

/** A time of day ("HH:MM"), picked from a calm sheet that works the same on phone and web. */
export function TimeField({ label, value, onChange, hint }: { label?: string; value: string; onChange: (hhmm: string) => void; hint?: string }) {
  const c = useColors();
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <View>
      {label ? (
        <AppText variant="label" color={c.textMuted} style={{ marginBottom: space.sm }}>
          {label}
        </AppText>
      ) : null}
      <Pressable
        onPress={() => {
          tap();
          setOpen(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${label ?? 'Time'}: ${timeText(value)}`}
        accessibilityHint="Changes the time"
        style={({ pressed }) => [styles.field, { backgroundColor: pressed ? c.insetPressed : c.inset }]}>
        <Clock size={20} color={c.textMuted} />
        <AppText style={{ flex: 1 }}>{timeText(value)}</AppText>
        <AppText variant="label" color={c.primary} style={{ fontFamily: font.semibold }}>
          {t('time.change')}
        </AppText>
      </Pressable>
      {hint ? (
        <AppText variant="caption" color={c.textFaint} style={{ marginTop: space.xs }}>
          {hint}
        </AppText>
      ) : null}
      {open ? (
        <TimeSheet
          value={value}
          onClose={() => setOpen(false)}
          onDone={(v) => {
            onChange(v);
            setOpen(false);
          }}
        />
      ) : null}
    </View>
  );
}

export function TimeSheet({ value, title, onClose, onDone }: { value: string; title?: string; onClose: () => void; onDone: (hhmm: string) => void }) {
  const c = useColors();
  const { t } = useT();
  const start = split(value);
  const [h12, setH] = useState(start.h12);
  const [m, setM] = useState(start.m);
  const [pm, setPm] = useState(start.pm);
  const picked = join(h12, m, pm);
  // Nudge by one minute for an exact time; rolls over the hour and am/pm.
  const nudge = (d: number) => {
    tap();
    const total = (((h12 % 12) + (pm ? 12 : 0)) * 60 + m + d + 1440) % 1440;
    const s = split(`${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`);
    setH(s.h12);
    setM(s.m);
    setPm(s.pm);
  };
  const step = (d: number) => (
    <Pressable
      onPress={() => nudge(d)}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={d > 0 ? 'One minute later' : 'One minute earlier'}
      style={({ pressed }) => [styles.step, { backgroundColor: pressed ? c.insetPressed : c.inset }]}>
      {d > 0 ? <Plus size={20} color={c.text} /> : <Minus size={20} color={c.text} />}
    </Pressable>
  );

  const cell = (on: boolean) => [styles.cell, { backgroundColor: on ? c.primary : c.inset }];
  const cellText = (on: boolean) => (on ? c.onPrimary : c.text);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close">
        <Pressable style={[styles.sheet, { backgroundColor: c.surface }]} onPress={() => {}}>
          <ScrollView bounces={false} contentContainerStyle={{ padding: space.xl }}>
            <AppText variant="heading">{title ?? t('time.choose')}</AppText>
            <View style={styles.bigRow}>
              {step(-1)}
              <AppText style={[styles.big, { color: c.text }]} tabular numberOfLines={1} adjustsFontSizeToFit>
                {timeText(picked)}
              </AppText>
              {step(1)}
            </View>

            <AppText variant="section" color={c.textFaint} style={styles.label}>
              {t('time.quick')}
            </AppText>
            <View style={styles.row}>
              {[10, 30].map((mins) => {
                // "In 10 min": a quick way to set a reminder for right now
                return (
                  <Pressable
                    key={`in${mins}`}
                    onPress={() => {
                      tap();
                      const d = new Date(Date.now() + mins * 60_000);
                      const s = split(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
                      setH(s.h12);
                      setM(s.m);
                      setPm(s.pm);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`In ${mins} minutes`}
                    style={[styles.quick, { borderColor: c.border }]}>
                    <AppText variant="label" style={{ fontFamily: font.medium }}>
                      In {mins} min
                    </AppText>
                  </Pressable>
                );
              })}
              {QUICK.map((q) => {
                const on = q === picked;
                return (
                  <Pressable
                    key={q}
                    onPress={() => {
                      tap();
                      const s = split(q);
                      setH(s.h12);
                      setM(s.m);
                      setPm(s.pm);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    style={[styles.quick, { borderColor: on ? c.gold : c.border, backgroundColor: on ? c.goldSoft : 'transparent' }]}>
                    <AppText variant="label" style={{ fontFamily: font.medium }}>
                      {timeText(q)}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>

            <AppText variant="section" color={c.textFaint} style={styles.label}>
              {t('time.hour')}
            </AppText>
            <View style={styles.grid}>
              {HOURS.map((h) => (
                <Pressable key={h} onPress={() => (tap(), setH(h))} accessibilityRole="button" accessibilityLabel={`${h} o'clock`} accessibilityState={{ selected: h === h12 }} style={cell(h === h12)}>
                  <AppText style={{ fontFamily: font.semibold }} color={cellText(h === h12)} tabular>
                    {h}
                  </AppText>
                </Pressable>
              ))}
            </View>

            <AppText variant="section" color={c.textFaint} style={styles.label}>
              {t('time.minutes')}
            </AppText>
            <View style={styles.grid}>
              {MINUTES.map((x) => (
                <Pressable key={x} onPress={() => (tap(), setM(x))} accessibilityRole="button" accessibilityLabel={`${x} minutes`} accessibilityState={{ selected: x === m }} style={cell(x === m)}>
                  <AppText style={{ fontFamily: font.semibold }} color={cellText(x === m)} tabular>
                    :{String(x).padStart(2, '0')}
                  </AppText>
                </Pressable>
              ))}
            </View>

            <View style={[styles.segment, { backgroundColor: c.inset, marginTop: space.lg }]}>
              {(['am', 'pm'] as const).map((k) => {
                const on = (k === 'pm') === pm;
                return (
                  <Pressable
                    key={k}
                    onPress={() => (tap(), setPm(k === 'pm'))}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    style={[styles.segItem, on && { backgroundColor: c.surface }]}>
                    <AppText variant="label" color={on ? c.text : c.textMuted} style={{ fontFamily: on ? font.semibold : font.medium }}>
                      {k === 'am' ? t('time.am') : t('time.pm')}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>

            <View style={{ flexDirection: 'row', gap: space.md, marginTop: space.xl }}>
              <Button label={t('common.cancel')} kind="outline" onPress={onClose} style={{ flex: 1 }} />
              <Button label={t('common.done')} icon={Check} onPress={() => onDone(picked)} style={{ flex: 2 }} />
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  field: { minHeight: 52, borderRadius: radius.md, paddingHorizontal: space.lg, flexDirection: 'row', alignItems: 'center', gap: space.md },
  backdrop: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { width: '100%', maxWidth: 480, maxHeight: '92%', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  // lineHeight with room above and below so the digits are never clipped
  big: { flex: 1, textAlign: 'center', fontFamily: font.bold, fontSize: 40, lineHeight: 52, letterSpacing: -0.5, paddingVertical: 2 },
  bigRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.md },
  step: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  label: { marginTop: space.lg, marginBottom: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  quick: { height: 38, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1, justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  cell: { width: '14.5%', minWidth: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  segment: { flexDirection: 'row', padding: 4, borderRadius: radius.md, gap: 4 },
  segItem: { flex: 1, height: 42, borderRadius: radius.md - 4, alignItems: 'center', justifyContent: 'center' },
});
