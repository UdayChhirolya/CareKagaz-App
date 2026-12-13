import { router, useLocalSearchParams } from 'expo-router';
import { Bell, BellPlus, ExternalLink, Folder, NotebookPen, Pencil, Share2, Star, Trash2 } from '@/components/icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, View } from 'react-native';

import { FolderNameSheet, MoveToFolderSheet } from '@/components/FolderSheet';
import { AddMediaButtons, MAX_MEDIA, MediaGrid, pickMedia } from '@/components/MediaGallery';
import { DocThumb } from '@/components/paper';
import { Header, Screen } from '@/components/Screen';
import { AppText, Banner, Button, FieldRow, Group, IconButton, Row, SectionTitle, Tag, tap, warn } from '@/components/ui';
import { addMedia, deleteDocument, deleteMedia, patchDocument } from '@/lib/api';
import {
  categoryMeta,
  daysUntil,
  expiryLabel,
  formatDate,
  isOutOfRange,
  memberLabel,
  rupees,
  timeLeft,
  urgency,
} from '@/lib/documents';
import { loadPaper } from '@/lib/files';
import { warmPdfViewer } from '@/lib/pdfHtml';
import { channelsText, describe, upcoming } from '@/lib/reminders';
import { useAppData } from '@/lib/store';
import { useDocument } from '@/lib/useDocument';
import { useUserFolders } from '@/lib/userFolders';
import { radius, space, useColors } from '@/theme';

function confirm(title: string, body: string, ok = 'Delete'): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${body}`));
  return new Promise((resolve) =>
    Alert.alert(title, body, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: ok, style: 'destructive', onPress: () => resolve(true) },
    ]),
  );
}

export default function DocumentDetail() {
  const c = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { memberById, refreshDocuments, vault } = useAppData();
  const { doc, error: loadError, offline, reload, update } = useDocument(id);
  const [uploading, setUploading] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const canAdd = !vault || vault.can_add;
  const canDelete = !vault || vault.can_delete;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'open' | 'share' | 'delete' | null>(null);
  const own = useUserFolders();
  const [folderSheet, setFolderSheet] = useState<'move' | 'new' | null>(null);

  // Start fetching the file so "Open" is instant.
  useEffect(() => {
    if (!doc) return;
    loadPaper(doc).catch(() => {});
    if (doc.mime_type === 'application/pdf') warmPdfViewer();
  }, [doc?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!doc) {
    return (
      <Screen>
        <Header title="" back />
        {loadError ? <Banner text={loadError} action="Try again" onAction={reload} /> : <ActivityIndicator color={c.primary} style={{ marginTop: space.huge }} />}
      </Screen>
    );
  }
  const d = doc;

  function open() {
    tap();
    // Photos and PDFs both open in our own full-screen viewer.
    router.push(`/view/${d.id}`);
  }

  async function togglePin() {
    tap();
    const next = !d.pinned;
    update({ ...d, pinned: next });
    try {
      update(await patchDocument(d.id, { pinned: next }));
      refreshDocuments();
    } catch (e) {
      update({ ...d, pinned: !next });
      setError(e instanceof Error ? e.message : 'Could not pin. Please try again.');
    }
  }

  async function moveTo(folder: string | null) {
    setFolderSheet(null);
    if ((d.folder ?? null) === folder) return;
    tap();
    const before = d.folder ?? null;
    update({ ...d, folder });
    try {
      update(await patchDocument(d.id, { folder: folder ?? '' }));
      refreshDocuments();
    } catch (e) {
      update({ ...d, folder: before });
      setError(e instanceof Error ? e.message : 'Could not move. Please try again.');
    }
  }

  async function remove() {
    const ok = await confirm('Delete this document?', `“${d.title}” moves to Recently deleted. You can bring it back within 30 days.`);
    if (!ok) return;
    setBusy('delete');
    try {
      await deleteDocument(d.id);
      warn();
      await refreshDocuments();
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete. Please try again.');
      setBusy(null);
    }
  }

  const cat = categoryMeta[d.category] ?? categoryMeta.other;
  const inFolder = own.folders.find((f) => f.id === d.folder);
  const days = daysUntil(d.expiry_date);
  const u = urgency(days);
  const left = timeLeft(d.expiry_date);
  const owner = memberById(d.member_id);
  const fields = [
    { label: 'Belongs to', value: owner ? (owner.relation === 'self' ? `${owner.name} (you)` : owner.name) : memberLabel(undefined) },
    { label: 'Name on it', value: d.person_name },
    { label: 'From', value: d.issuer },
    { label: 'Date', value: formatDate(d.document_date) },
    { label: d.expiry_date ? `${expiryLabel(d.category)} till` : 'Valid till', value: formatDate(d.expiry_date) },
    { label: 'Amount', value: rupees(d.amount) },
    { label: 'Pages', value: d.pages > 1 ? String(d.pages) : null },
  ].filter((f): f is { label: string; value: string } => !!f.value);

  return (
    <Screen>
      <Header
        title={d.title}
        back
        subtitle={[inFolder?.name ?? cat.label, memberLabel(owner)].join(' · ')}
        right={
          <View style={{ flexDirection: 'row', marginRight: -space.sm }}>
            <IconButton icon={Star} label={d.pinned ? 'Unpin' : 'Pin to Home'} onPress={togglePin} color={d.pinned ? c.gold : undefined} />
            <IconButton icon={Share2} label="Share" onPress={() => router.push({ pathname: '/document/[id]/share', params: { id: d.id } })} />
          </View>
        }
      />

      {d.mime_type === 'text/plain' ? (
        // A note you wrote or told CareKagaz: show the words themselves.
        <View style={[styles.note, { backgroundColor: c.surface, borderColor: c.border, borderLeftColor: c.gold }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.sm }}>
            <NotebookPen size={16} color={c.gold} />
            <AppText variant="section" color={c.gold}>
              Note
            </AppText>
          </View>
          <AppText style={{ fontSize: 17, lineHeight: 26 }} selectable>
            {d.full_text}
          </AppText>
        </View>
      ) : (
        <>
          <Pressable
            onPress={open}
            accessibilityRole="button"
            accessibilityLabel={`Open ${d.title}`}
            style={({ pressed }) => [styles.preview, { backgroundColor: pressed ? c.insetPressed : c.inset }]}>
            <DocThumb doc={d} width={180} height={236} />
          </Pressable>
          <Button
            label={d.mime_type === 'application/pdf' ? 'Open PDF' : 'Open photo'}
            icon={ExternalLink}
            onPress={open}
            loading={busy === 'open'}
            style={{ marginTop: space.md }}
          />
        </>
      )}

      {left ? (
        <View style={[styles.left, { backgroundColor: u === 'expired' ? c.dangerSoft : u === 'soon' ? c.warningSoft : c.primarySoft }]}>
          <AppText variant="label" color={u === 'expired' ? c.danger : u === 'soon' ? c.warning : c.onPrimarySoft}>
            {expiryLabel(d.category)}
          </AppText>
          <AppText variant="title" color={u === 'expired' ? c.danger : u === 'soon' ? c.warning : c.onPrimarySoft}>
            {left}
          </AppText>
          <AppText variant="caption" color={c.textMuted}>
            {days != null && days < 0 ? 'Ended' : 'Ends'} on {formatDate(d.expiry_date)}
          </AppText>
        </View>
      ) : null}

      {offline ? (
        <View style={{ marginTop: space.lg }}>
          <Banner tone="neutral" text="You're offline. Showing what's saved on this device. Changes need the internet." />
        </View>
      ) : null}
      {error ? (
        <View style={{ marginTop: space.lg }}>
          <Banner text={error} />
        </View>
      ) : null}

      {d.summary ? (
        <AppText color={c.textMuted} style={{ marginTop: space.xl }}>
          {d.summary}
        </AppText>
      ) : null}

      <SectionTitle title="Photos & videos" style={{ marginTop: space.xxl }} />
      {d.media?.length ? (
        <MediaGrid
          docId={d.id}
          media={d.media}
          onDelete={
            canDelete
              ? async (m) => {
                  try {
                    update(await deleteMedia(d.id, m.id));
                  } catch (e) {
                    setMediaError(e instanceof Error ? e.message : 'Could not delete. Please try again.');
                  }
                }
              : undefined
          }
        />
      ) : (
        <AppText variant="caption" color={c.textMuted} style={{ marginBottom: space.md }}>
          Keep related photos or short videos with it, like the product itself or the shop’s bill.
        </AppText>
      )}
      {canAdd && (d.media?.length ?? 0) < MAX_MEDIA ? (
        <View style={{ marginTop: d.media?.length ? space.md : 0 }}>
          {uploading ? (
            <ActivityIndicator color={c.primary} />
          ) : (
            <AddMediaButtons
              disabled={offline}
              onPick={async (from) => {
                setMediaError(null);
                const picked = await pickMedia(from, MAX_MEDIA - (d.media?.length ?? 0));
                if (picked.error) setMediaError(picked.error);
                if (!picked.files.length) return;
                setUploading(true);
                try {
                  update(await addMedia(d.id, picked.files));
                } catch (e) {
                  setMediaError(e instanceof Error ? e.message : 'Could not add. Please try again.');
                } finally {
                  setUploading(false);
                }
              }}
            />
          )}
        </View>
      ) : null}
      {mediaError ? (
        <View style={{ marginTop: space.md }}>
          <Banner text={mediaError} />
        </View>
      ) : null}

      <SectionTitle title="Reminders" style={{ marginTop: space.xxl }} />
      {d.reminders.length > 0 ? (
        <Group>
          {d.reminders.map((r) => {
            const next = upcoming(r, d)[0];
            return (
              <Row
                key={r.id}
                onPress={() => router.push({ pathname: '/document/[id]/reminder', params: { id: d.id, rid: r.id } })}
                leading={<Bell size={20} color={next ? c.primary : c.textFaint} />}
                title={r.label || describe(r)}
                subtitle={[r.label ? describe(r) : null, channelsText(r), next ? `Next: ${formatDate(next.fireAt.toISOString())}` : 'Finished']
                  .filter(Boolean)
                  .join(' · ')}
                numberOfLines={2}
              />
            );
          })}
        </Group>
      ) : (
        <AppText variant="caption" color={c.textMuted} style={{ marginBottom: space.md }}>
          No reminder yet. Get a phone notification or email before a date that matters.
        </AppText>
      )}
      <Button
        label="Set reminder"
        icon={BellPlus}
        kind="tonal"
        onPress={() => router.push({ pathname: '/document/[id]/reminder', params: { id: d.id } })}
        style={{ marginTop: d.reminders.length ? space.md : 0 }}
      />

      <SectionTitle
        title="Details"
        action="Edit"
        onAction={() => router.push({ pathname: '/document/[id]/edit', params: { id: d.id } })}
        style={{ marginTop: space.xxl }}
      />
      <Group>
        {fields.map((f) => (
          <FieldRow key={f.label} label={f.label} value={f.value} />
        ))}
        {canAdd ? (
          <Row
            onPress={() => setFolderSheet('move')}
            leading={<Folder size={20} color={inFolder ? c.primary : c.textMuted} />}
            title="Folder"
            subtitle={inFolder ? inFolder.name : `${cat.label} (filed on its own). Tap to move it into your own folder.`}
            numberOfLines={2}
          />
        ) : null}
        <Row
          onPress={() => router.push({ pathname: '/document/[id]/edit', params: { id: d.id, focus: 'note' } })}
          title="Original kept at"
          subtitle={d.note || 'Add where the original is kept, e.g. blue file in the almirah'}
          trailing={<Pencil size={16} color={c.textMuted} />}
          chevron={false}
          numberOfLines={3}
        />
      </Group>

      {d.lab_values.length > 0 && (
        <>
          <SectionTitle title="Test results" style={{ marginTop: space.xxl }} />
          <Group>
            {d.lab_values.map((v, i) => {
              const out = isOutOfRange(v.value, v.normal_range);
              return (
                <View key={`${v.test_name}-${i}`} style={styles.line}>
                  <View style={{ flex: 1 }}>
                    <AppText variant="bodyStrong">{v.test_name}</AppText>
                    {v.normal_range ? (
                      <AppText variant="caption" color={c.textMuted}>
                        Normal {v.normal_range}
                      </AppText>
                    ) : null}
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: space.xs }}>
                    <AppText variant="bodyStrong" tabular color={out ? c.warning : c.text}>
                      {v.value} {v.unit ?? ''}
                    </AppText>
                    {out ? <Tag label="Outside range" tone="warning" /> : null}
                  </View>
                </View>
              );
            })}
          </Group>
          {d.lab_values.some((v) => isOutOfRange(v.value, v.normal_range)) ? (
            <AppText variant="caption" color={c.textMuted} style={{ marginTop: space.sm }}>
              Ranges are as printed on the report. Please discuss results with your doctor.
            </AppText>
          ) : null}
        </>
      )}

      {d.medicines.length > 0 && (
        <>
          <SectionTitle title="Medicines" style={{ marginTop: space.xxl }} />
          <Group>
            {d.medicines.map((m, i) => (
              <View key={`${m.name}-${i}`} style={styles.line}>
                <View style={{ flex: 1 }}>
                  <AppText variant="bodyStrong">{[m.name, m.dose].filter(Boolean).join(' ')}</AppText>
                  <AppText variant="caption" color={c.textMuted}>
                    {[m.timing, m.duration].filter(Boolean).join(' · ') || 'No timing written'}
                  </AppText>
                </View>
              </View>
            ))}
          </Group>
        </>
      )}

      <View style={{ flexDirection: 'row', gap: space.md, marginTop: space.xxxl }}>
        <Button
          label="Edit details"
          icon={Pencil}
          kind="outline"
          onPress={() => router.push({ pathname: '/document/[id]/edit', params: { id: d.id } })}
          style={{ flex: 1 }}
        />
        <Button label="Delete" icon={Trash2} kind="danger" onPress={remove} loading={busy === 'delete'} style={{ flex: 1 }} />
      </View>
      {folderSheet === 'move' ? (
        <MoveToFolderSheet
          folders={own.folders}
          current={inFolder?.id ?? null}
          onClose={() => setFolderSheet(null)}
          onPick={moveTo}
          onNew={() => setFolderSheet('new')}
        />
      ) : null}
      {folderSheet === 'new' ? (
        <FolderNameSheet
          onClose={() => setFolderSheet((s) => (s === 'new' ? null : s))}
          onSave={async (name) => {
            const f = await own.create(name);
            await moveTo(f.id);
          }}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  note: { padding: space.lg, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderLeftWidth: 3 },
  preview: { alignItems: 'center', paddingVertical: space.xl, borderRadius: radius.lg },
  left: { marginTop: space.lg, padding: space.lg, borderRadius: radius.lg, gap: 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 60 },
});
