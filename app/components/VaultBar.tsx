// On Home: whose documents you are looking at, and a quick switch between your
// own vault and any a family member shared with you.
import { router } from 'expo-router';
import { ArrowLeftRight, Users } from '@/components/icons';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { listAccess, type AccessGrant } from '@/lib/api';
import { useAppData } from '@/lib/store';
import { rightsText, vaultName } from '@/lib/vault';
import { font, radius, space, useColors } from '@/theme';
import { AppText, tap } from './ui';

export function VaultBar() {
  const c = useColors();
  const { vault, openVault, session } = useAppData();
  const [received, setReceived] = useState<AccessGrant[]>([]);

  useEffect(() => {
    if (!session) return;
    listAccess()
      .then((r) => setReceived(r.received))
      .catch(() => {});
  }, [session]);

  if (!vault && !received.length) return null;

  const pick = (g: AccessGrant | null) => {
    tap();
    openVault(g ? { owner_id: g.owner_id, owner_name: g.owner_name, owner_email: g.owner_email, can_add: g.can_add, can_delete: g.can_delete } : null);
  };

  return (
    <View style={{ marginBottom: space.lg }}>
      {vault ? (
        <View style={[styles.banner, { backgroundColor: c.goldSoft, borderColor: c.gold }]}>
          <Users size={18} color={c.gold} />
          <View style={{ flex: 1 }}>
            <AppText variant="bodyStrong">{`${vaultName(vault)}'s documents`}</AppText>
            <AppText variant="caption" color={c.textMuted}>
              Shared with you · {rightsText(vault)}
            </AppText>
          </View>
          <Pressable onPress={() => pick(null)} accessibilityRole="button" style={[styles.back, { backgroundColor: c.surface }]}>
            <AppText variant="label" color={c.primary} style={{ fontFamily: font.semibold }}>
              My documents
            </AppText>
          </Pressable>
        </View>
      ) : null}
      {received.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingTop: vault ? space.sm : 0 }}>
          <Pressable onPress={() => (tap(), router.push('/access' as never))} style={[styles.chip, { borderColor: c.border }]} accessibilityRole="button">
            <ArrowLeftRight size={14} color={c.textMuted} />
            <AppText variant="caption" color={c.textMuted}>
              Switch
            </AppText>
          </Pressable>
          {!vault ? null : (
            <Pressable onPress={() => pick(null)} style={[styles.chip, { borderColor: c.border }]} accessibilityRole="button">
              <AppText variant="caption">Mine</AppText>
            </Pressable>
          )}
          {received.map((g) => {
            const on = vault?.owner_id === g.owner_id;
            return (
              <Pressable
                key={g.id}
                onPress={() => !on && pick(g)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={[styles.chip, { borderColor: on ? c.primary : c.border, backgroundColor: on ? c.primarySoft : 'transparent' }]}>
                <AppText variant="caption" color={on ? c.onPrimarySoft : c.text}>
                  {`${vaultName(g)}'s`}
                </AppText>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 1 },
  back: { paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.pill },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.md, height: 32, borderRadius: radius.pill, borderWidth: 1 },
});
