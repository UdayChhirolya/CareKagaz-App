import { Plus, X } from '@/components/icons';
import { useState } from 'react';
import { View } from 'react-native';

import { Header, Screen } from '@/components/Screen';
import { AppText, Avatar, Banner, Button, Chip, Group, IconButton, Row, TextField } from '@/components/ui';
import { addMember, type Relation } from '@/lib/api';
import { relationLabel } from '@/lib/documents';
import { useAppData } from '@/lib/store';
import { space, useColors } from '@/theme';

const QUICK: Relation[] = ['father', 'mother', 'spouse', 'grandmother', 'grandfather', 'son', 'daughter', 'sibling'];

type Person = { key: string; name: string; relation: Relation };

export default function Welcome() {
  const c = useColors();
  const { session, refresh } = useAppData();
  const meta = session?.user.user_metadata ?? {};
  const [name, setName] = useState<string>(meta.full_name ?? meta.name ?? '');
  const [people, setPeople] = useState<Person[]>([]);
  const [draft, setDraft] = useState<{ relation: Relation; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addDraft() {
    if (!draft || !draft.name.trim()) return;
    setPeople((p) => [...p, { key: `${Date.now()}`, name: draft.name.trim(), relation: draft.relation }]);
    setDraft(null);
  }

  async function finish() {
    if (!name.trim()) {
      setError('Please enter your name.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await addMember(name.trim(), 'self');
      for (const p of people) await addMember(p.name, p.relation);
      await refresh(); // members now exist, so the app opens
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Please try again.');
      setSaving(false);
    }
  }

  return (
    <Screen footer={<Button label="Continue" onPress={finish} loading={saving} />}>
      <Header title="Welcome to CareKagaz" subtitle="Two quick things so we can file documents under the right person." />

      <TextField
        label="Your name"
        value={name}
        onChangeText={setName}
        placeholder="e.g. Uday Chhirolya"
        autoComplete="name"
        textContentType="name"
        returnKeyType="done"
      />

      <AppText variant="heading" style={{ marginTop: space.xxxl }}>
        Who else do you look after?
      </AppText>
      <AppText color={c.textMuted} style={{ marginTop: space.xs, marginBottom: space.lg }}>
        Add parents, grandparents or anyone whose documents you keep. You can do this later too.
      </AppText>

      {people.length > 0 && (
        <Group style={{ marginBottom: space.lg }}>
          {people.map((p) => (
            <Row
              key={p.key}
              leading={<Avatar name={p.name} seed={p.key} size={36} />}
              title={p.name}
              subtitle={relationLabel[p.relation]}
              trailing={
                <IconButton icon={X} label={`Remove ${p.name}`} color={c.textMuted} onPress={() => setPeople((all) => all.filter((x) => x.key !== p.key))} />
              }
            />
          ))}
        </Group>
      )}

      {draft ? (
        <View style={{ gap: space.lg, padding: space.lg, borderRadius: 16, backgroundColor: c.inset }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {QUICK.map((r) => (
              <Chip key={r} label={relationLabel[r]} selected={draft.relation === r} onPress={() => setDraft({ ...draft, relation: r })} />
            ))}
          </View>
          <TextField
            label={`${relationLabel[draft.relation]}'s name`}
            value={draft.name}
            onChangeText={(t) => setDraft({ ...draft, name: t })}
            placeholder="Full name, as on their documents"
            autoFocus
            returnKeyType="done"
            onSubmitEditing={addDraft}
          />
          <View style={{ flexDirection: 'row', gap: space.md }}>
            <Button label="Cancel" kind="ghost" onPress={() => setDraft(null)} style={{ flex: 1 }} />
            <Button label="Add" onPress={addDraft} disabled={!draft.name.trim()} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <Button label="Add a family member" icon={Plus} kind="tonal" onPress={() => setDraft({ relation: 'father', name: '' })} />
      )}

      {error ? (
        <View style={{ marginTop: space.xl }}>
          <Banner text={error} />
        </View>
      ) : null}
    </Screen>
  );
}
