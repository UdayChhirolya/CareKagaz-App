import { router, useLocalSearchParams } from 'expo-router';
import { Droplet, HeartPulse, Pencil, Phone, Stethoscope, WifiOff } from '@/components/icons';
import { useEffect, useMemo, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';

import { Header, Screen } from '@/components/Screen';
import { AppText, Avatar, Banner, Button, Card, Chip, Group, Hero, Row, SectionTitle, TextField } from '@/components/ui';
import { setMemberInfo, type EmergencyInfo, type Member } from '@/lib/api';
import { categoryMeta, formatDate, isHealth, relationLabel } from '@/lib/documents';
import { loadEmergency, saveEmergency, type EmergencySnapshot } from '@/lib/offline';
import { useAppData } from '@/lib/store';
import { font, radius, space, useColors } from '@/theme';

const BLOOD = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const KEY_KINDS = new Set(['insurance', 'identity']);

/** One screen per person with what a doctor or helper needs. Works offline. */
export default function Emergency() {
  const c = useColors();
  const params = useLocalSearchParams<{ member?: string }>();
  const { members, documents, membersState, setMembers } = useAppData();
  const [offline, setOffline] = useState<EmergencySnapshot | null>(null);
  const [who, setWho] = useState<string | null>(params.member ?? null);
  const [editing, setEditing] = useState(false);

  const live = membersState === 'ready' && members.length > 0;

  // Keep a copy on the device every time it's seen online.
  const snapshot = useMemo<EmergencySnapshot | null>(() => {
    if (!live) return null;
    const docs: EmergencySnapshot['docs'] = {};
    for (const m of members) {
      const mine = documents.filter((d) => d.member_id === m.id);
      const key = mine.filter((d) => KEY_KINDS.has(d.category));
      const medical = mine.filter((d) => isHealth(d.category)).slice(0, 2);
      docs[m.id] = [...key, ...medical].map(({ id, title, issuer, category, expiry_date }) => ({ id, title, issuer, category, expiry_date }));
    }
    return { savedAt: new Date().toISOString(), members, docs };
  }, [live, members, documents]);

  useEffect(() => {
    if (snapshot) saveEmergency(snapshot);
    else loadEmergency().then(setOffline);
  }, [snapshot]);

  const data = snapshot ?? offline;
  const list = data?.members ?? [];
  const person = list.find((m) => m.id === who) ?? list.find((m) => m.relation === 'self') ?? list[0];

  if (!person) {
    return (
      <Screen>
        <Header title="Emergency card" back />
        <AppText color={c.textMuted}>Open this once with internet and it will work offline after that.</AppText>
      </Screen>
    );
  }

  if (editing && live) {
    return (
      <EditInfo
        member={person}
        onDone={(m) => {
          if (m) setMembers(members.map((x) => (x.id === m.id ? m : x)));
          setEditing(false);
        }}
      />
    );
  }

  const info = person.info ?? {};
  const empty = !Object.values(info).some(Boolean);
  const docs = data?.docs[person.id] ?? [];
  const facts = (
    [
      ['Allergies', info.allergies],
      ['Conditions', info.conditions],
      ['Regular medicines', info.medicines],
      ['Doctor', info.doctor],
      ['Notes', info.notes],
    ] as const
  ).filter(([, v]) => v);

  return (
    <Screen>
      <Header title="Emergency card" back subtitle="Show this to a doctor or helper. It opens even without internet." />

      {!live ? (
        <View style={{ marginBottom: space.lg }}>
          <Banner tone="warning" text={`Offline copy from ${formatDate(data?.savedAt.slice(0, 10))}.`} />
        </View>
      ) : null}

      {list.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.xl, marginBottom: space.xl }} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.xl }}>
          {list.map((m) => (
            <Chip key={m.id} label={m.name.split(' ')[0]} selected={m.id === person.id} onPress={() => setWho(m.id)} leading={<Avatar name={m.name} seed={m.id} size={28} />} />
          ))}
        </ScrollView>
      ) : null}

      <Hero>
        <View style={styles.heroTop}>
          <Avatar name={person.name} seed={person.id} size={48} />
          <View style={{ flex: 1 }}>
            <AppText variant="title" color={c.heroText}>
              {person.name}
            </AppText>
            <AppText color={c.heroMuted}>{relationLabel[person.relation]}</AppText>
          </View>
          <HeartPulse size={22} color={c.heroMuted} />
        </View>
        <View style={[styles.blood, { borderTopColor: c.heroLine }]}>
          <Droplet size={18} color={c.heroMuted} />
          <AppText color={c.heroMuted}>Blood group</AppText>
          <AppText color={c.heroText} style={{ marginLeft: 'auto', fontFamily: font.serifBold, fontSize: 26 }}>
            {info.blood_group || '—'}
          </AppText>
        </View>
      </Hero>

      {empty ? (
        <Card style={{ marginTop: space.xl }}>
          <AppText variant="bodyStrong">Nothing added yet</AppText>
          <AppText color={c.textMuted} style={{ marginTop: space.xs }}>
            Add blood group, allergies, regular medicines and who to call. It takes a minute and can save time in a hospital.
          </AppText>
        </Card>
      ) : facts.length ? (
        <Group style={{ marginTop: space.xl }}>
          {facts.map(([label, v]) => (
              <View key={label} style={styles.fact}>
                <AppText variant="caption" color={c.textMuted}>
                  {label}
                </AppText>
                <AppText variant="bodyStrong" style={{ marginTop: 2 }}>
                  {v}
                </AppText>
              </View>
            ))}
        </Group>
      ) : null}

      {info.contact_phone ? (
        <Button
          label={`Call ${info.contact_name || 'emergency contact'}`}
          icon={Phone}
          onPress={() => Linking.openURL(`tel:${info.contact_phone!.replace(/[^\d+]/g, '')}`)}
          style={{ marginTop: space.xl }}
        />
      ) : null}

      {docs.length > 0 && (
        <>
          <SectionTitle title="Important documents" style={{ marginTop: space.xxxl }} />
          <Group>
            {docs.map((d) => {
              const Icon = categoryMeta[d.category]?.icon ?? Stethoscope;
              return (
                <Row
                  key={d.id}
                  onPress={live ? () => router.push(`/document/${d.id}`) : undefined}
                  leading={
                    <View style={[styles.docIcon, { backgroundColor: c.inset }]}>
                      <Icon size={20} color={c.textMuted} />
                    </View>
                  }
                  title={d.title}
                  subtitle={[d.issuer, d.expiry_date ? `Valid till ${formatDate(d.expiry_date)}` : null].filter(Boolean).join(' · ')}
                />
              );
            })}
          </Group>
        </>
      )}

      {live ? (
        <Button label={empty ? 'Add emergency details' : 'Edit details'} icon={Pencil} kind={empty ? 'primary' : 'outline'} onPress={() => setEditing(true)} style={{ marginTop: space.xxl }} />
      ) : (
        <View style={styles.offlineNote}>
          <WifiOff size={16} color={c.textMuted} />
          <AppText variant="caption" color={c.textMuted}>
            Connect to the internet to edit.
          </AppText>
        </View>
      )}
    </Screen>
  );
}

function EditInfo({ member, onDone }: { member: Member; onDone: (m: Member | null) => void }) {
  const c = useColors();
  const [f, setF] = useState<EmergencyInfo>({ ...(member.info ?? {}) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof EmergencyInfo) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    setSaving(true);
    setError(null);
    try {
      onDone(await setMemberInfo(member.id, f));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Please try again.');
      setSaving(false);
    }
  }

  return (
    <Screen
      footer={
        <View style={{ flexDirection: 'row', gap: space.md }}>
          <Button label="Cancel" kind="outline" onPress={() => onDone(null)} style={{ flex: 1 }} />
          <Button label="Save" loading={saving} onPress={save} style={{ flex: 2 }} />
        </View>
      }>
      <Header title={member.name.split(' ')[0]} subtitle="Emergency details. Only you can see these." />
      <AppText variant="label" color={c.textMuted} style={{ marginBottom: space.sm }}>
        Blood group
      </AppText>
      <View style={styles.bloodChips}>
        {BLOOD.map((b) => (
          <Chip key={b} label={b} selected={f.blood_group === b} onPress={() => setF((x) => ({ ...x, blood_group: x.blood_group === b ? null : b }))} />
        ))}
      </View>
      <View style={{ gap: space.lg, marginTop: space.xl }}>
        <TextField label="Allergies" value={f.allergies ?? ''} onChangeText={set('allergies')} placeholder="e.g. Penicillin, peanuts" maxLength={300} />
        <TextField label="Conditions" value={f.conditions ?? ''} onChangeText={set('conditions')} placeholder="e.g. Diabetes, BP" maxLength={300} />
        <TextField label="Regular medicines" value={f.medicines ?? ''} onChangeText={set('medicines')} placeholder="e.g. Metformin 500 mg twice a day" maxLength={300} />
        <TextField label="Doctor" value={f.doctor ?? ''} onChangeText={set('doctor')} placeholder="Name and hospital" maxLength={120} />
        <TextField label="Emergency contact name" value={f.contact_name ?? ''} onChangeText={set('contact_name')} maxLength={80} />
        <TextField label="Emergency contact phone" value={f.contact_phone ?? ''} onChangeText={set('contact_phone')} keyboardType="phone-pad" maxLength={24} />
        <TextField label="Notes" value={f.notes ?? ''} onChangeText={set('notes')} placeholder="Anything else a doctor should know" maxLength={400} multiline />
      </View>
      {error ? (
        <View style={{ marginTop: space.lg }}>
          <Banner text={error} />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  blood: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.lg, paddingTop: space.md, borderTopWidth: 1 },
  fact: { paddingHorizontal: space.lg, paddingVertical: space.md },
  docIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  bloodChips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  offlineNote: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xxl, justifyContent: 'center' },
});
