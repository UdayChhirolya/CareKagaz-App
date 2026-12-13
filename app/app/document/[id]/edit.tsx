import { router, useLocalSearchParams } from 'expo-router';
import { Check } from '@/components/icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';

import { DateField } from '@/components/DateField';
import { Header, Screen } from '@/components/Screen';
import { AppText, Avatar, Banner, Button, Chip, SectionTitle, TextField } from '@/components/ui';
import { patchDocument, type Category, type DocumentPatch, type StoredDocument } from '@/lib/api';
import { categoryMeta, memberLabel } from '@/lib/documents';
import { useAppData } from '@/lib/store';
import { useDocument } from '@/lib/useDocument';
import { space, useColors } from '@/theme';

const TYPES = Object.keys(categoryMeta) as Category[];

export default function EditPaper() {
  const c = useColors();
  const { id, focus } = useLocalSearchParams<{ id: string; focus?: string }>();
  const { doc, update } = useDocument(id);
  const { members, refreshDocuments } = useAppData();
  const [form, setForm] = useState<DocumentPatch | null>(null);
  const [amount, setAmount] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (doc && !form) {
      setForm({
        title: doc.title,
        category: doc.category,
        member_id: doc.member_id,
        person_name: doc.person_name ?? '',
        issuer: doc.issuer ?? '',
        document_date: doc.document_date ?? null,
        expiry_date: doc.expiry_date ?? null,
        note: doc.note ?? '',
      });
      setAmount(doc.amount != null ? String(doc.amount) : '');
    }
  }, [doc, form]);

  if (!doc || !form) {
    return (
      <Screen>
        <Header title="Edit details" back />
        <ActivityIndicator color={c.primary} style={{ marginTop: space.huge }} />
      </Screen>
    );
  }

  const set = (k: keyof DocumentPatch) => (v: string | null) => setForm((f) => ({ ...f!, [k]: v }));

  async function save(d: StoredDocument) {
    if (!form!.title?.trim()) return setError('Give the document a name.');
    const amt = amount.trim() ? Number(amount.replace(/[,₹\s]/g, '')) : null;
    if (amt != null && (Number.isNaN(amt) || amt < 0)) return setError('Amount should be a number.');
    const next: DocumentPatch = {
      ...form!,
      title: form!.title.trim(),
      person_name: form!.person_name?.trim() || null,
      issuer: form!.issuer?.trim() || null,
      note: form!.note?.trim() || null,
      amount: amt,
    };
    // Only send what changed.
    const changes = Object.fromEntries(
      Object.entries(next).filter(([k, v]) => (d as Record<string, unknown>)[k] !== v && !((d as Record<string, unknown>)[k] == null && v == null)),
    ) as DocumentPatch;
    if (!Object.keys(changes).length) return router.back();
    setSaving(true);
    setError(null);
    try {
      update(await patchDocument(d.id, changes));
      refreshDocuments();
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Please try again.');
      setSaving(false);
    }
  }

  return (
    <Screen
      footer={
        <View style={{ flexDirection: 'row', gap: space.md }}>
          <Button label="Cancel" kind="outline" onPress={() => router.back()} style={{ flex: 1 }} />
          <Button label="Save" icon={Check} onPress={() => save(doc)} loading={saving} style={{ flex: 2 }} />
        </View>
      }>
      <Header title="Edit details" back subtitle="Fix anything we read wrong. Reminders use these dates." />

      <View style={{ gap: space.lg }}>
        <TextField label="Name" value={form.title ?? ''} onChangeText={set('title')} placeholder="e.g. Samsung TV bill" maxLength={120} />

        <View>
          <AppText variant="label" color={c.textMuted} style={{ marginBottom: space.sm }}>
            Type
          </AppText>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.xl }} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.xl }}>
            {TYPES.map((t) => (
              <Chip key={t} label={categoryMeta[t].label} selected={form.category === t} onPress={() => setForm((f) => ({ ...f!, category: t }))} />
            ))}
          </ScrollView>
        </View>

        <View>
          <AppText variant="label" color={c.textMuted} style={{ marginBottom: space.sm }}>
            Belongs to
          </AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {members.map((m) => (
              <Chip
                key={m.id}
                label={memberLabel(m)}
                selected={form.member_id === m.id}
                onPress={() => setForm((f) => ({ ...f!, member_id: m.id }))}
                leading={<Avatar name={m.name} seed={m.id} size={28} />}
              />
            ))}
          </View>
        </View>

        <DateField label="Date on the document (bought, issued or tested)" value={form.document_date} onChange={set('document_date')} />
        <DateField label="Valid till (warranty, policy or expiry)" value={form.expiry_date} onChange={set('expiry_date')} placeholder="No end date" />
        <TextField label="From (shop, bank, insurer, hospital)" value={form.issuer ?? ''} onChangeText={set('issuer')} placeholder="e.g. Croma" maxLength={120} />
        <TextField label="Amount (₹)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="e.g. 32990" />
        <TextField label="Name on the document" value={form.person_name ?? ''} onChangeText={set('person_name')} maxLength={120} />

        <SectionTitle title="Original kept at" style={{ marginTop: space.md, marginBottom: 0 }} />
        <TextField
          label="Where is the original kept? Any note."
          value={form.note ?? ''}
          onChangeText={set('note')}
          placeholder="e.g. Blue file, top shelf of the bedroom almirah"
          multiline
          autoFocus={focus === 'note'}
          maxLength={300}
          style={{ marginTop: -space.sm }}
        />
      </View>

      {error ? (
        <View style={{ marginTop: space.xl }}>
          <Banner text={error} />
        </View>
      ) : null}
    </Screen>
  );
}
