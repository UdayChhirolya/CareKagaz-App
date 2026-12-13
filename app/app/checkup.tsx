import { router } from 'expo-router';
import { AlertTriangle, BellRing, CircleCheck, HeartPulse, IdCard, ShieldPlus, Upload, X, type LucideIcon } from '@/components/icons';
import { Pressable, StyleSheet, View } from 'react-native';

import { Header, Screen } from '@/components/Screen';
import { ScoreRing } from '@/components/ScoreRing';
import { AppText, Group, tap } from '@/components/ui';
import { vaultCheck, type CheckItem } from '@/lib/checkup';
import { useHomePrefs } from '@/lib/homePrefs';
import { useT } from '@/lib/i18n';
import { useAppData } from '@/lib/store';
import { elevation, font, radius, space, useColors } from '@/theme';

function iconFor(item: CheckItem): LucideIcon {
  if (item.key.startsWith('ended')) return AlertTriangle;
  if (item.key.startsWith('remind')) return BellRing;
  if (item.key.startsWith('blood') || item.key.startsWith('contact')) return HeartPulse;
  if (item.key === 'insurance') return ShieldPlus;
  if (item.key === 'identity') return IdCard;
  return Upload;
}

/** Vault check: a score and the few things that would complete the vault. */
export default function Checkup() {
  const c = useColors();
  const { t } = useT();
  const { documents, members } = useAppData();
  const home = useHomePrefs();
  const check = vaultCheck(documents, members, t, home.skipped);

  return (
    <Screen>
      <Header back title={t('check.title')} subtitle={t('check.sub')} />

      <View style={[styles.hero, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 1)]}>
        <ScoreRing score={check.score} size={104} stroke={9} />
        <View style={{ flex: 1 }}>
          <AppText variant="title">{check.todo.length ? t('check.score', { done: check.done, total: check.total }) : t('check.perfect')}</AppText>
          <AppText color={c.textMuted} style={{ marginTop: space.xs }}>
            {check.todo.length ? (check.todo.length === 1 ? t('check.leftOne') : t('check.left', { n: check.todo.length })) : t('check.perfectSub')}
          </AppText>
        </View>
      </View>

      {check.todo.length ? (
        <Group style={{ marginTop: space.xxl }}>
          {check.todo.map((item) => {
            const Icon = iconFor(item);
            const fg = item.tone === 'danger' ? c.danger : item.tone === 'warning' ? c.warning : c.onPrimarySoft;
            const bg = item.tone === 'danger' ? c.dangerSoft : item.tone === 'warning' ? c.warningSoft : c.primarySoft;
            return (
              <Pressable
                key={item.key}
                onPress={() => {
                  tap();
                  router.push(item.href as never);
                }}
                accessibilityRole="button"
                style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.inset }]}>
                <View style={[styles.icon, { backgroundColor: bg }]}>
                  <Icon size={18} color={fg} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <AppText variant="bodyStrong" numberOfLines={2}>
                    {item.title}
                  </AppText>
                  <AppText variant="caption" color={c.textMuted} numberOfLines={2}>
                    {item.detail}
                  </AppText>
                </View>
                <Pressable
                  onPress={() => {
                    tap();
                    home.skip(item.key);
                  }}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('check.skip')}: ${item.title}`}
                  style={({ pressed }) => [styles.skip, { backgroundColor: pressed ? c.insetPressed : c.inset }]}>
                  <X size={14} color={c.textMuted} />
                  <AppText variant="caption" color={c.textMuted}>
                    {t('check.skip')}
                  </AppText>
                </Pressable>
              </Pressable>
            );
          })}
        </Group>
      ) : (
        <View style={[styles.done, { backgroundColor: c.successSoft }]}>
          <CircleCheck size={22} color={c.success} />
          <AppText variant="bodyStrong" color={c.success} style={{ fontFamily: font.semibold }}>
            {t('check.perfectSub')}
          </AppText>
        </View>
      )}

      {home.skipped.length ? (
        <Pressable onPress={() => (tap(), home.unskipAll())} accessibilityRole="button" style={{ alignSelf: 'center', marginTop: space.xl, padding: space.sm }}>
          <AppText variant="label" color={c.primary}>
            {t('check.showSkipped', { n: home.skipped.length })}
          </AppText>
        </Pressable>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: space.xl, padding: space.xl, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 64 },
  icon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  skip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.sm, height: 30, borderRadius: 15 },
  done: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.xxl, padding: space.lg, borderRadius: radius.lg },
});
