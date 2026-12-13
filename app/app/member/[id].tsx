import { router, useLocalSearchParams } from 'expo-router';
import { FileText, Trash2 } from '@/components/icons';
import { useState } from 'react';
import { Alert, Platform, View } from 'react-native';

import { Header, Screen } from '@/components/Screen';
import { Banner, Button, Chip, TextField } from '@/components/ui';
import { addMember, deleteMember, RELATIONS, updateMember, type Relation } from '@/lib/api';
import { relationLabel } from '@/lib/documents';
import { useAppData } from '@/lib/store';
import { space } from '@/theme';

const CHOICES = RELATIONS.filter((r) => r !== 'self');

function confirmRemove(name: string, count: number): Promise<boolean> {
  const body = count
    ? `${name} and their ${count === 1 ? 'document' : `${count} documents`} will be deleted for good.`
    : `${name} will be removed from your family.`;
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`Remove ${name}?\n\n${body}`));
  return new Promise((resolve) =>
    Alert.alert(`Remove ${name}?`, body, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Remove', style: 'destructive', onPress: () => resolve(true) },
    ]),
  );
}

export default function MemberEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { memberById, documents, refresh, vault } = useAppData();
  const existing = id === 'new' ? undefined : memberById(id);
  const isSelf = existing?.relation === 'self';
  const [name, setName] = useState(existing?.name ?? '');
  const [relation, setRelation] = useState<Relation>(existing?.relation ?? 'father');
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const count = existing ? documents.filter((d) => d.member_id === existing.id).length : 0;

  async function save() {
    if (!name.trim()) return setError('Please enter a name.');
    setBusy('save');
    setError(null);
    try {
      if (existing) await updateMember(existing.id, name.trim(), relation);
      else await addMember(name.trim(), relation);
      await refresh();
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Please try again.');
      setBusy(null);
    }
  }

  async function remove() {
    if (!existing || !(await confirmRemove(existing.name, count))) return;
    setBusy('remove');
    try {
      await deleteMember(existing.id);
      await refresh();
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove. Please try again.');
      setBusy(null);
    }
  }

  return (
    <Screen footer={<Button label={existing ? 'Save changes' : 'Add to family'} onPress={save} loading={busy === 'save'} disabled={!name.trim()} />}>
      <Header back title={existing ? existing.name : 'Add a family member'} subtitle={existing ? relationLabel[existing.relation] : 'Their documents will be filed under this name.'} />

      {existing ? (
        <Button
          label={count ? `See ${count === 1 ? '1 document' : `${count} documents`}` : 'No documents yet'}
          icon={FileText}
          kind="tonal"
          disabled={!count}
          onPress={() => router.navigate({ pathname: '/documents', params: { member: existing.id } })}
          style={{ marginBottom: space.xxl }}
        />
      ) : null}

      <TextField label="Name" value={name} onChangeText={setName} placeholder="Full name, as on their documents" autoFocus={!existing} returnKeyType="done" />

      {!isSelf && (
        <View style={{ marginTop: space.xl }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {CHOICES.map((r) => (
              <Chip key={r} label={relationLabel[r]} selected={relation === r} onPress={() => setRelation(r)} />
            ))}
          </View>
        </View>
      )}

      {error ? (
        <View style={{ marginTop: space.xl }}>
          <Banner text={error} />
        </View>
      ) : null}

      {existing && !isSelf && !vault ? (
        <Button label={`Remove ${existing.name.split(' ')[0]}`} icon={Trash2} kind="danger" onPress={remove} loading={busy === 'remove'} style={{ marginTop: space.huge }} />
      ) : null}
    </Screen>
  );
}
