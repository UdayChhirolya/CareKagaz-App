// Family access: let a family member (son, wife…) see your vault from their own
// account, with the rights you pick. They sign in with that Google email and
// your documents show up for them; nothing is copied, so both always see the
// same documents. You can change or remove access any time.
import { router } from 'expo-router';
import { Activity, Check, Eye, FolderOpen, Mail, Pencil, Trash2, UserPlus, UserX } from '@/components/icons';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Header, Screen } from '@/components/Screen';
import { AppText, Avatar, Banner, Button, Card, Group, Row, SectionTitle, TextField, tap } from '@/components/ui';
import { changeAccess, giveAccess, listAccess, listActivity, removeAccess, type AccessGrant, type ActivityEntry } from '@/lib/api';
import { when } from '@/lib/history';
import { useAppData } from '@/lib/store';
import { rightsText, vaultName } from '@/lib/vault';
import { radius, space, useColors } from '@/theme';

type Rights = { can_add: boolean; can_delete: boolean };

const confirm = (text: string) => (Platform.OS === 'web' ? window.confirm(text) : true);

export default function Access() {
  const c = useColors();
  const { openVault, vault } = useAppData();
  const [data, setData] = useState<{ given: AccessGrant[]; received: AccessGrant[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<AccessGrant | null>(null);
  const [log, setLog] = useState<ActivityEntry[]>([]);
  const [showAll, setShowAll] = useState(false);

  const fetchAll = useCallback(
    () =>
      listAccess()
        .then((d) => {
          setData(d);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : 'Could not load.')),
    [],
  );
  const load = () => void fetchAll();
  useEffect(() => {
    fetchAll();
    listActivity()
      .then(setLog)
      .catch(() => {});
  }, [fetchAll]);

  const open = (g: AccessGrant | null) => {
    tap();
    openVault(g ? { owner_id: g.owner_id, owner_name: g.owner_name, owner_email: g.owner_email, can_add: g.can_add, can_delete: g.can_delete } : null);
    router.navigate('/');
  };

  return (
    <Screen>
      <Header back title="Family access" subtitle="Share all your documents with someone you trust. They see them in their own CareKagaz." />

      {error ? <Banner text={error} action="Try again" onAction={load} /> : null}
      {!data && !error ? <ActivityIndicator color={c.primary} style={{ marginTop: space.xl }} /> : null}

      {data ? (
        <>
          <SectionTitle title="People who can see your documents" />
          {data.given.length ? (
            <Group>
              {data.given.map((g) => (
                <Row
                  key={g.id}
                  leading={<Avatar name={g.email} seed={g.email} size={40} />}
                  title={g.email}
                  subtitle={rightsText(g)}
                  onPress={() => (tap(), setEditing(g))}
                />
              ))}
            </Group>
          ) : (
            <Card>
              <AppText color={c.textMuted}>No one yet. Add your wife, son or anyone you trust.</AppText>
            </Card>
          )}

          {editing ? (
            <RightsCard
              key={editing.id}
              email={editing.email}
              initial={editing}
              saveLabel="Save"
              onCancel={() => setEditing(null)}
              onSave={async (r) => {
                await changeAccess(editing.id, r.can_add, r.can_delete);
                setEditing(null);
                load();
              }}
              onRemove={async () => {
                if (!confirm(`Remove access for ${editing.email}? They will stop seeing your documents.`)) return;
                await removeAccess(editing.id);
                setEditing(null);
                load();
              }}
            />
          ) : adding ? (
            <RightsCard
              saveLabel="Give access"
              onCancel={() => setAdding(false)}
              onSave={async (r, email) => {
                await giveAccess(email!, r.can_add, r.can_delete);
                setAdding(false);
                load();
              }}
            />
          ) : (
            <Button label="Add a person" icon={UserPlus} kind="tonal" onPress={() => (tap(), setAdding(true))} style={{ marginTop: space.lg }} />
          )}

          {data.given.length || log.length ? (
            <>
              <SectionTitle title="What they did" style={{ marginTop: space.xxxl }} />
              {log.length ? (
                <Group>
                  {(showAll ? log : log.slice(0, 8)).map((e) => (
                    <Row
                      key={e.id}
                      leading={<Activity size={18} color={c.textMuted} />}
                      title={`${e.by.split('@')[0]} ${e.action}${e.title ? ` ${e.title}` : ''}`}
                      subtitle={`${when(e.at)} · ${e.by}`}
                      numberOfLines={2}
                      onPress={e.doc_id && e.title ? () => router.push({ pathname: '/document/[id]', params: { id: e.doc_id! } }) : undefined}
                      chevron={!!(e.doc_id && e.title)}
                    />
                  ))}
                </Group>
              ) : (
                <Card>
                  <AppText color={c.textMuted}>
                    When someone you shared with opens, adds, edits or deletes a document, it shows here. Only you see this.
                  </AppText>
                </Card>
              )}
              {log.length > 8 ? (
                <Button label={showAll ? 'Show less' : `Show all ${log.length}`} kind="ghost" onPress={() => setShowAll(!showAll)} style={{ marginTop: space.sm }} />
              ) : null}
            </>
          ) : null}

          <SectionTitle title="Shared with you" style={{ marginTop: space.xxxl }} />
          {data.received.length ? (
            <Group>
              <Row
                leading={<View style={[styles.icon, { backgroundColor: c.primarySoft }]}><FolderOpen size={18} color={c.onPrimarySoft} /></View>}
                title="My documents"
                subtitle={vault ? 'Go back to your own vault' : 'Open now'}
                onPress={() => open(null)}
              />
              {data.received.map((g) => {
                const name = vaultName({ ...g, owner_name: g.owner_name });
                const here = vault?.owner_id === g.owner_id;
                return (
                  <Row
                    key={g.id}
                    leading={<Avatar name={g.owner_name || g.owner_email} seed={g.owner_id} size={40} />}
                    title={`${name}'s documents`}
                    subtitle={`${here ? 'Open now · ' : ''}${rightsText(g)} · ${g.owner_email}`}
                    onPress={() => open(g)}
                  />
                );
              })}
            </Group>
          ) : (
            <Card>
              <AppText color={c.textMuted}>
                When someone shares their documents with your email, they show up here.
              </AppText>
            </Card>
          )}
          {data.received.length ? (
            <Pressable
              onPress={async () => {
                const g = data.received.find((x) => x.owner_id === vault?.owner_id) ?? data.received[0];
                if (!confirm(`Stop seeing ${vaultName(g)}'s documents? They can share again later.`)) return;
                await removeAccess(g.id);
                if (vault?.owner_id === g.owner_id) open(null);
                load();
              }}
              accessibilityRole="button"
              style={styles.leave}>
              <UserX size={16} color={c.textMuted} />
              <AppText variant="label" color={c.textMuted}>
                Leave a shared vault
              </AppText>
            </Pressable>
          ) : null}

          <View style={[styles.how, { backgroundColor: c.inset }]}>
            <Mail size={16} color={c.textMuted} />
            <AppText variant="caption" color={c.textMuted} style={{ flex: 1 }}>
              The person signs in to CareKagaz with the same Google email. Your documents appear under Profile › Family access ›
              Shared with you. Reminders stay on your phone only.
            </AppText>
          </View>
        </>
      ) : null}
    </Screen>
  );
}

function RightsCard({
  email: fixedEmail,
  initial,
  saveLabel,
  onSave,
  onCancel,
  onRemove,
}: {
  email?: string;
  initial?: Rights;
  saveLabel: string;
  onSave: (r: Rights, email?: string) => Promise<void>;
  onCancel: () => void;
  onRemove?: () => Promise<void>;
}) {
  const c = useColors();
  const [email, setEmail] = useState('');
  const [rights, setRights] = useState<Rights>(initial ?? { can_add: false, can_delete: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const all = rights.can_add && rights.can_delete;
  const validEmail = !!fixedEmail || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const opt = (key: 'view' | 'can_add' | 'can_delete' | 'all', Icon: typeof Eye, title: string, body: string) => {
    const on = key === 'view' ? true : key === 'all' ? all : rights[key];
    const locked = key === 'view';
    return (
      <Pressable
        key={key}
        disabled={locked}
        onPress={() => {
          tap();
          if (key === 'all') setRights(all ? { can_add: false, can_delete: false } : { can_add: true, can_delete: true });
          else if (key !== 'view') setRights({ ...rights, [key]: !rights[key] });
        }}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on, disabled: locked }}
        style={styles.opt}>
        <View style={[styles.box, { borderColor: on ? c.primary : c.textFaint, backgroundColor: on ? c.primary : 'transparent', opacity: locked ? 0.6 : 1 }]}>
          {on ? <Check size={14} color="#FFFFFF" strokeWidth={3} /> : null}
        </View>
        <Icon size={18} color={c.textMuted} />
        <View style={{ flex: 1 }}>
          <AppText variant="bodyStrong">{title}</AppText>
          <AppText variant="caption" color={c.textMuted}>
            {body}
          </AppText>
        </View>
      </Pressable>
    );
  };

  return (
    <Card style={{ marginTop: space.lg }}>
      {fixedEmail ? (
        <AppText variant="bodyStrong">{fixedEmail}</AppText>
      ) : (
        <TextField
          label="Their Google email"
          value={email}
          onChangeText={setEmail}
          placeholder="name@gmail.com"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
        />
      )}
      <AppText variant="label" color={c.textMuted} style={{ marginTop: space.lg, marginBottom: space.xs }}>
        What can they do?
      </AppText>
      {opt('view', Eye, 'View and download', 'Always on. They can open, download and ask about your documents.')}
      {opt('can_add', Pencil, 'Add and edit', 'Upload new documents, change details, set reminders.')}
      {opt('can_delete', Trash2, 'Delete', 'Move documents to Recently deleted.')}
      {opt('all', Check, 'All of the above', 'Full access, like you. Only you can manage who has access.')}

      {error ? (
        <View style={{ marginTop: space.md }}>
          <Banner text={error} />
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.md, marginTop: space.lg }}>
        <Button label="Cancel" kind="outline" onPress={onCancel} style={{ flex: 1 }} />
        <Button label={saveLabel} loading={busy} disabled={!validEmail} onPress={() => run(() => onSave(rights, email.trim()))} style={{ flex: 2 }} />
      </View>
      {onRemove ? (
        <Button label="Remove access" icon={UserX} kind="danger" onPress={() => run(onRemove)} style={{ marginTop: space.md }} />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  opt: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, minHeight: 52 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  leave: { flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'center', marginTop: space.lg, padding: space.sm },
  how: { flexDirection: 'row', gap: space.sm, marginTop: space.xxl, padding: space.md, borderRadius: radius.md },
});
