import { useFocusEffect } from 'expo-router';
import { RotateCcw, Trash2 } from '@/components/icons';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, View } from 'react-native';

import { DocThumb } from '@/components/paper';
import { EmptyState, Header, Screen } from '@/components/Screen';
import { AppText, Banner, Button, done, Group, tap, warn } from '@/components/ui';
import { deleteForever, emptyTrash, listTrash, restoreDocument, type DocumentSummary } from '@/lib/api';
import { memberLabel } from '@/lib/documents';
import { useAppData } from '@/lib/store';
import { font, radius, space, useColors } from '@/theme';

const DAYS = 30;

function daysLeft(deletedAt?: string | null) {
  if (!deletedAt) return DAYS;
  const gone = new Date(deletedAt).getTime() + DAYS * 86_400_000;
  return Math.max(0, Math.ceil((gone - Date.now()) / 86_400_000));
}

function ask(title: string, body: string, ok: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${body}`));
  return new Promise((resolve) =>
    Alert.alert(title, body, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: ok, style: 'destructive', onPress: () => resolve(true) },
    ]),
  );
}

/** Recently deleted: documents wait here 30 days and can be brought back. */
export default function Trash() {
  const c = useColors();
  const { memberById, refreshDocuments, vault } = useAppData();
  // Removing for good is the owner's call; family members can only restore.
  const isOwner = !vault;
  const [items, setItems] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await listTrash());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load Recently deleted.');
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  async function act(id: string, fn: () => Promise<unknown>, haptic: () => void) {
    setBusy(id);
    setError(null);
    try {
      await fn();
      haptic();
      setItems((l) => (l ?? []).filter((d) => d.id !== id));
      refreshDocuments();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  async function removeForever(d: DocumentSummary) {
    if (!(await ask('Delete for good?', `“${d.title}” and its file will be removed. This can't be undone.`, 'Delete'))) return;
    act(d.id, () => deleteForever(d.id), warn);
  }

  async function emptyAll() {
    if (!items?.length) return;
    const n = items.length;
    if (!(await ask('Empty Recently deleted?', `${n === 1 ? 'This document' : `These ${n} documents`} will be removed for good. This can't be undone.`, 'Empty'))) return;
    setBusy('all');
    try {
      await emptyTrash();
      warn();
      setItems([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not empty. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen
      onRefresh={async () => {
        setPulling(true);
        await load();
        setPulling(false);
      }}
      refreshing={pulling}
      footer={
        items?.length && isOwner ? (
          <Button label={busy === 'all' ? 'Emptying…' : 'Empty Recently deleted'} icon={Trash2} kind="danger" loading={busy === 'all'} onPress={emptyAll} />
        ) : undefined
      }>
      <Header title="Recently deleted" back subtitle={`Documents stay here for ${DAYS} days, then they're removed for good.`} />

      {error ? (
        <View style={{ marginBottom: space.lg }}>
          <Banner text={error} action="Try again" onAction={load} />
        </View>
      ) : null}

      {items === null && !error ? <ActivityIndicator color={c.primary} style={{ marginTop: space.huge }} /> : null}

      {items?.length === 0 ? <EmptyState icon={Trash2} title="Nothing here" body="Documents you delete wait here for 30 days, in case you change your mind." /> : null}

      {items?.length ? (
        <Group>
          {items.map((d) => {
            const left = daysLeft(d.deleted_at);
            return (
              <View key={d.id} style={styles.row}>
                <DocThumb doc={d} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <AppText variant="bodyStrong" numberOfLines={2}>
                    {d.title}
                  </AppText>
                  <AppText variant="caption" color={left <= 3 ? c.danger : c.textMuted} numberOfLines={1}>
                    {[memberLabel(memberById(d.member_id)), left === 0 ? 'Goes today' : `${left} ${left === 1 ? 'day' : 'days'} left`].filter(Boolean).join(' · ')}
                  </AppText>
                  <View style={styles.actions}>
                    {busy === d.id ? (
                      <ActivityIndicator color={c.primary} style={{ height: 36 }} />
                    ) : (
                      <>
                        <Pressable
                          onPress={() => {
                            tap();
                            act(d.id, () => restoreDocument(d.id), done);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Restore ${d.title}`}
                          style={({ pressed }) => [styles.restore, { backgroundColor: pressed ? c.insetPressed : c.primarySoft }]}>
                          <RotateCcw size={15} color={c.onPrimarySoft} strokeWidth={2.3} />
                          <AppText variant="label" color={c.onPrimarySoft} style={{ fontFamily: font.semibold }}>
                            Restore
                          </AppText>
                        </Pressable>
                        {isOwner ? (
                          <Pressable
                            onPress={() => removeForever(d)}
                            accessibilityRole="button"
                            accessibilityLabel={`Delete ${d.title} for good`}
                            style={({ pressed }) => [styles.restore, pressed && { backgroundColor: c.inset }]}>
                            <Trash2 size={15} color={c.danger} strokeWidth={2.2} />
                            <AppText variant="label" color={c.danger}>
                              Delete
                            </AppText>
                          </Pressable>
                        ) : null}
                      </>
                    )}
                  </View>
                </View>
              </View>
            );
          })}
        </Group>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.lg, paddingHorizontal: space.lg },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.md, marginLeft: -space.xs },
  restore: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: space.md, borderRadius: radius.pill },
});
