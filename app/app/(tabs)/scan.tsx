import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { AlertCircle, BellPlus, CloudUpload, Link2, Camera, Check, ChevronRight, Copy, FileText, FileUp, Files, Image as ImageIcon, Lock, NotebookPen, Plus, Share2, Sparkles, X, type LucideIcon } from '@/components/icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { BottomSheet } from '@/components/FolderSheet';
import { Header, Screen } from '@/components/Screen';
import { AppText, Avatar, Banner, Button, Card, Chip, FieldRow, Group, Hero, SectionTitle, Tag, done } from '@/components/ui';
import { extractDocument, isOffline, saveDocument, type Extracted, type PickedFile, type StoredDocument } from '@/lib/api';
import { categoryMeta, formatDate, guessMemberId, isOutOfRange, memberLabel, rupees } from '@/lib/documents';
import { folderOf } from '@/lib/folders';
import { takeSharedFiles } from '@/lib/shareIn';
import { outboxSupported } from '@/lib/outbox';
import { useT } from '@/lib/i18n';
import { useAppData } from '@/lib/store';
import { vaultName } from '@/lib/vault';
import { font, radius, space, useCategoryTint, useColors } from '@/theme';
import { useUserFolders } from '@/lib/userFolders';

type State =
  | { step: 'idle' }
  | { step: 'pages'; files: PickedFile[] }
  | { step: 'reading'; files: PickedFile[] }
  | { step: 'review'; files: PickedFile[]; doc: Extracted }
  | { step: 'saved'; saved: StoredDocument }
  | { step: 'batch'; total: number; saved: StoredDocument[]; skipped: string[]; queued: number; finished: boolean }
  | { step: 'queued'; files: PickedFile[] }
  | { step: 'error'; files: PickedFile[]; message: string };

const MAX_PAGES = 20;
const MAX_NOTE = 300;

const isImage = (f: PickedFile) => f.mimeType.startsWith('image/');

export default function ScanScreen() {
  const [state, setState] = useState<State>({ step: 'idle' });
  // A note or caption typed before uploading; saved with each document.
  const [note, setNote] = useState('');
  const { members, refreshDocuments, queueUpload, vault } = useAppData();
  const { shared } = useLocalSearchParams<{ shared?: string }>();
  const navigation = useNavigation();

  // A sideways swipe on the page strip must scroll the pages, not switch tabs.
  useEffect(() => {
    navigation.setOptions({ swipeEnabled: state.step === 'idle' || state.step === 'saved' });
  }, [navigation, state.step]);

  // Files shared from WhatsApp, Gmail or Files (Android) land here, on the
  // ready screen first: add more, or a caption.
  useEffect(() => {
    if (!shared) return;
    const files = takeSharedFiles();
    if (!files?.length) return;
    // after this render, like the AI-reading path used to
    setTimeout(() => setState({ step: 'pages', files: files.slice(0, MAX_PAGES) }), 0);
  }, [shared]);

  /** Several separate documents picked at once: read and file each one on its own. */
  async function runEach(files: PickedFile[]) {
    let saved: StoredDocument[] = [];
    let skipped: string[] = [];
    let queued = 0;
    const show = (finished = false) => setState({ step: 'batch', total: files.length, saved, skipped, queued, finished });
    show();
    for (const f of files) {
      try {
        const doc = await extractDocument([f]);
        if (doc.duplicate_of) {
          skipped = [...skipped, `${doc.title || f.name} (already saved)`];
        } else {
          const { duplicate_of: _dup, ...details } = doc;
          const member = guessMemberId(members, doc.person_name);
          if (!member) throw new Error('Add a family member first.');
          saved = [...saved, await saveDocument([f], details, member, note, doc.folder)];
        }
      } catch (e) {
        if (isOffline(e) && outboxSupported) {
          try {
            await queueUpload([f]);
            queued += 1;
            show();
            continue;
          } catch {
            // fall through
          }
        }
        skipped = [...skipped, `${f.name}: ${e instanceof Error ? e.message : 'could not be read'}`];
      }
      show();
    }
    refreshDocuments();
    done();
    show(true);
  }

  async function run(files: PickedFile[]) {
    setState({ step: 'reading', files });
    try {
      const doc = await extractDocument(files);
      // File it straight away: the AI picked the category and we know whose it
      // is. Only a likely duplicate stops for a look first.
      const member = guessMemberId(members, doc.person_name);
      if (!doc.duplicate_of && member) {
        const { duplicate_of: _dup, ...details } = doc;
        const saved = await saveDocument(files, details, member, note, doc.folder);
        refreshDocuments();
        done();
        setState({ step: 'saved', saved });
        return;
      }
      setState({ step: 'review', files, doc });
    } catch (e) {
      // No internet on a phone: keep the files and file them once it's back.
      if (isOffline(e) && outboxSupported) {
        try {
          await queueUpload(files);
          done();
          setState({ step: 'queued', files });
          return;
        } catch {
          // couldn't keep a copy: fall through to the error
        }
      }
      setState({ step: 'error', files, message: e instanceof Error ? e.message : 'Something went wrong.' });
    }
  }

  /** Take a photo; the pages screen lets you add more pages of the same paper. */
  async function takePhoto(existing: PickedFile[] = []) {
    if (Platform.OS !== 'web') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return;
    }
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (!r.canceled) setState({ step: 'pages', files: [...existing, toPicked(r.assets[0], existing.length)] });
    else if (existing.length) setState({ step: 'pages', files: existing });
  }

  /** Photos from the gallery, added to what is already picked. */
  async function fromGallery(existing: PickedFile[] = []) {
    const room = MAX_PAGES - existing.length;
    if (room <= 0) return;
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
      allowsMultipleSelection: true,
      selectionLimit: room,
      orderedSelection: true,
    });
    if (r.canceled) return;
    const files = r.assets.slice(0, room).map((a, i) => toPicked(a, existing.length + i));
    setState({ step: 'pages', files: [...existing, ...files] });
  }

  /** PDFs or images from Files, added to what is already picked. */
  async function fromFiles(existing: PickedFile[] = []) {
    const room = MAX_PAGES - existing.length;
    if (room <= 0) return;
    const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: true });
    if (r.canceled) return;
    const files = r.assets.slice(0, room).map((a) => ({ uri: a.uri, name: a.name, mimeType: a.mimeType ?? 'application/pdf', file: a.file ?? null }));
    setState({ step: 'pages', files: [...existing, ...files] });
  }

  const reset = () => {
    setNote('');
    setState({ step: 'idle' });
  };

  return (
    <>
      {state.step === 'idle' && vault && !vault.can_add ? <ViewOnly name={vaultName(vault)} /> : null}
      {state.step === 'idle' && !(vault && !vault.can_add) && <Idle onCamera={() => takePhoto()} onGallery={() => fromGallery()} onFiles={() => fromFiles()} />}
      {state.step === 'pages' && (
        <Pages
          files={state.files}
          note={note}
          onNote={setNote}
          onCamera={() => takePhoto(state.files)}
          onGallery={() => fromGallery(state.files)}
          onFiles={() => fromFiles(state.files)}
          onRemove={(i) => {
            const files = state.files.filter((_, n) => n !== i);
            setState(files.length ? { step: 'pages', files } : { step: 'idle' });
          }}
          onDone={() => run(state.files)}
          onEach={() => runEach(state.files)}
          onCancel={reset}
        />
      )}
      {state.step === 'reading' && <Reading files={state.files} />}
      {state.step === 'error' && <ErrorView message={state.message} onRetry={() => run(state.files)} onReset={reset} />}
      {state.step === 'review' && (
        <Review files={state.files} doc={state.doc} note={note} onSaved={(saved) => {
          done();
          setState({ step: 'saved', saved });
        }} onRetake={reset} />
      )}
      {state.step === 'saved' && <Saved saved={state.saved} onAnother={reset} />}
      {state.step === 'batch' && <Batch {...state} onAnother={reset} />}
      {state.step === 'queued' && <Queued count={state.files.length} onAnother={reset} />}
    </>
  );
}

function toPicked(a: ImagePicker.ImagePickerAsset, n = 0): PickedFile {
  const mimeType = a.mimeType ?? 'image/jpeg';
  return { uri: a.uri, name: a.fileName ?? `page-${n + 1}.${mimeType.split('/')[1] ?? 'jpg'}`, mimeType, file: a.file ?? null };
}

/* ───────── Ready to upload: files, add more, caption ───────── */

function Pages({
  files,
  note,
  onNote,
  onCamera,
  onGallery,
  onFiles,
  onRemove,
  onDone,
  onEach,
  onCancel,
}: {
  files: PickedFile[];
  note: string;
  onNote: (s: string) => void;
  onCamera: () => void;
  onGallery: () => void;
  onFiles: () => void;
  onRemove: (i: number) => void;
  onDone: () => void;
  onEach: () => void;
  onCancel: () => void;
}) {
  const c = useColors();
  const many = files.length > 1;
  const full = files.length >= MAX_PAGES;
  const [adding, setAdding] = useState(false);
  const pick = (go: () => void) => () => {
    setAdding(false);
    // let the sheet close before the picker opens (iOS won't show both)
    setTimeout(go, Platform.OS === 'ios' ? 350 : 0);
  };

  return (
    <Screen
      inTabs
      footer={
        many ? (
          <View style={{ gap: space.sm }}>
            <Button label={`Save as ${files.length} separate documents`} icon={Files} onPress={onEach} />
            <View style={{ flexDirection: 'row', gap: space.md }}>
              <Button label="Cancel" kind="ghost" onPress={onCancel} style={{ flex: 1 }} />
              <Button label="Join as one document" kind="outline" onPress={onDone} style={{ flex: 2 }} />
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', gap: space.md }}>
            <Button label="Cancel" kind="outline" onPress={onCancel} style={{ flex: 1 }} />
            <Button label="Read & save" icon={Sparkles} onPress={onDone} style={{ flex: 2 }} />
          </View>
        )
      }>
      <Header title={many ? `${files.length} files` : '1 file'} subtitle={many ? 'Save each one on its own, or join them into one document.' : undefined} />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.xl }} contentContainerStyle={{ gap: space.md, paddingHorizontal: space.xl }}>
        {files.map((f, i) => (
          <View key={`${f.uri}-${i}`} style={[styles.page, { backgroundColor: c.inset }]}>
            {isImage(f) ? (
              <Image source={{ uri: f.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            ) : (
              <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.md }]}>
                <FileText size={34} color={c.textMuted} />
                <AppText variant="caption" color={c.textMuted} numberOfLines={2} style={{ textAlign: 'center' }}>
                  {f.name}
                </AppText>
              </View>
            )}
            <View style={[styles.pageNo, { backgroundColor: c.text }]}>
              <AppText variant="caption" color={c.bg}>
                {i + 1}
              </AppText>
            </View>
            <Pressable onPress={() => onRemove(i)} accessibilityRole="button" accessibilityLabel={`Remove ${i + 1}`} hitSlop={8} style={[styles.pageX, { backgroundColor: c.surface }]}>
              <X size={16} color={c.text} />
            </Pressable>
          </View>
        ))}
      </ScrollView>

      {!full ? (
        <Pressable
          onPress={() => setAdding(true)}
          accessibilityRole="button"
          accessibilityLabel="Add more"
          style={({ pressed }) => [styles.addMore, { borderColor: c.border, backgroundColor: pressed ? c.inset : c.surface }]}>
          <Plus size={20} color={c.primary} />
          <AppText variant="bodyStrong" color={c.primary}>
            Add more
          </AppText>
        </Pressable>
      ) : null}

      <TextInput
        value={note}
        onChangeText={(t) => onNote(t.slice(0, MAX_NOTE))}
        multiline
        maxLength={MAX_NOTE}
        placeholder="Add a caption (optional)"
        placeholderTextColor={c.textFaint}
        selectionColor={c.primary}
        accessibilityLabel="Caption"
        style={[styles.caption, { color: c.text, backgroundColor: c.surface, borderColor: c.border }]}
      />

      {adding ? (
        <BottomSheet onClose={() => setAdding(false)}>
          <AppText variant="heading" style={{ marginBottom: space.md }}>
            Add more
          </AppText>
          <SourceOption icon={Camera} title="Camera" body="Take a photo" onPress={pick(onCamera)} />
          <SourceOption icon={ImageIcon} title="Gallery" body="Choose photos" onPress={pick(onGallery)} />
          <SourceOption icon={FileUp} title="Files" body="PDFs or photos from your files" onPress={pick(onFiles)} />
          <Button label="Cancel" kind="ghost" onPress={() => setAdding(false)} style={{ marginTop: space.sm }} />
        </BottomSheet>
      ) : null}
    </Screen>
  );
}

function SourceOption({ icon: Icon, title, body, onPress }: { icon: LucideIcon; title: string; body: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={({ pressed }) => [styles.option, { backgroundColor: pressed ? c.inset : 'transparent' }]}>
      <View style={[styles.optionIcon, { backgroundColor: c.primarySoft }]}>
        <Icon size={20} color={c.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText variant="bodyStrong">{title}</AppText>
        <AppText variant="caption" color={c.textMuted}>
          {body}
        </AppText>
      </View>
      <ChevronRight size={18} color={c.textFaint} />
    </Pressable>
  );
}

function ViewOnly({ name }: { name: string }) {
  const c = useColors();
  const { openVault } = useAppData();
  return (
    <Screen>
      <View style={{ alignItems: 'center', paddingTop: space.huge }}>
        <Lock size={32} color={c.textMuted} />
        <AppText variant="title" style={{ marginTop: space.lg, textAlign: 'center' }}>
          {`You can only view ${name}'s documents`}
        </AppText>
        <AppText color={c.textMuted} style={{ marginTop: space.sm, textAlign: 'center', maxWidth: 340 }}>
          {`To add documents here, ask ${name} to give you "Add and edit" in Family access. Or switch to your own documents.`}
        </AppText>
        <Button label="My documents" onPress={() => openVault(null)} style={{ marginTop: space.xxl, alignSelf: 'stretch' }} />
      </View>
    </Screen>
  );
}

/* ───────── Choose a source ───────── */

function Idle({ onCamera, onGallery, onFiles }: { onCamera: () => void; onGallery: () => void; onFiles: () => void }) {
  const c = useColors();
  const { t } = useT();
  return (
    <Screen>
      <Header title={t('add.title')} subtitle={t('add.sub')} />

      <Hero onPress={onCamera} style={styles.camera}>
        <View style={[styles.cameraIcon, { backgroundColor: c.heroLine }]}>
          <Camera size={28} color={c.heroText} strokeWidth={1.8} />
        </View>
        <AppText variant="title" color={c.heroText} style={{ marginTop: space.lg }}>
          {t('add.photo')}
        </AppText>
        <AppText color={c.heroMuted} style={{ marginTop: 2 }}>
          {t('add.photoSub')}
        </AppText>
      </Hero>

      <Group style={{ marginTop: space.lg }}>
        <SourceRow icon={ImageIcon} title={t('add.gallery')} body={t('add.gallerySub')} onPress={onGallery} />
        <SourceRow icon={FileUp} title={t('add.pdf')} body={t('add.pdfSub')} onPress={onFiles} />
        <SourceRow icon={NotebookPen} title={t('add.note')} body={t('add.noteSub')} onPress={() => router.push('/note')} />
        <SourceRow icon={Link2} title={t('add.link')} body={t('add.linkSub')} onPress={() => router.push('/import')} />
      </Group>

      {Platform.OS === 'android' ? (
        <Card style={[styles.tip, { backgroundColor: c.goldSoft, borderColor: c.goldSoft }]}>
          <Share2 size={18} color={c.gold} />
          <AppText variant="caption" color={c.text} style={{ flex: 1 }}>
            {t('add.shareTip')}
          </AppText>
        </Card>
      ) : null}

      <View style={styles.privacy}>
        <Lock size={14} color={c.textMuted} />
        <AppText variant="caption" color={c.textMuted} style={{ textAlign: 'center' }}>
          {t('add.masked')}
        </AppText>
      </View>
    </Screen>
  );
}

function SourceRow({ icon: Icon, title, body, onPress }: { icon: LucideIcon; title: string; body: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title}>
      {({ pressed }) => (
        <View style={[styles.source, pressed && { backgroundColor: c.inset }]}>
          <View style={[styles.sourceIcon, { backgroundColor: c.primarySoft }]}>
            <Icon size={20} color={c.onPrimarySoft} strokeWidth={1.9} />
          </View>
          <View style={{ flex: 1 }}>
            <AppText variant="bodyStrong">{title}</AppText>
            <AppText variant="caption" color={c.textMuted}>
              {body}
            </AppText>
          </View>
        </View>
      )}
    </Pressable>
  );
}

/* ───────── Reading ───────── */

const STEPS = ['Reading the text', 'Finding dates and amounts', 'Filing it in the right category'];

function Reading({ files }: { files: PickedFile[] }) {
  const file = files[0];
  const c = useColors();
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => Math.min(n + 1, STEPS.length - 1)), 3500);
    return () => clearInterval(t);
  }, []);
  const isImage = file.mimeType.startsWith('image/');
  return (
    <Screen>
      <View style={{ alignItems: 'center', paddingTop: space.huge }}>
        <View style={[styles.previewFrame, { backgroundColor: c.inset }]}>
          {isImage ? (
            <Image source={{ uri: file.uri }} style={styles.preview} resizeMode="cover" />
          ) : (
            <FileUp size={48} color={c.textFaint} />
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.xxl }}>
          <ActivityIndicator color={c.primary} />
          <AppText variant="title">{STEPS[i]}…</AppText>
        </View>
        <AppText color={c.textMuted} style={{ marginTop: space.sm, textAlign: 'center' }}>
          {files.length > 1 ? `${files.length} pages · usually 20 to 40 seconds.` : 'Usually 10 to 20 seconds.'}
        </AppText>
      </View>
    </Screen>
  );
}

/* ───────── Error ───────── */

function ErrorView({ message, onRetry, onReset }: { message: string; onRetry: () => void; onReset: () => void }) {
  const c = useColors();
  return (
    <Screen>
      <View style={{ alignItems: 'center', paddingTop: space.huge * 1.5 }}>
        <AlertCircle size={40} color={c.danger} strokeWidth={1.7} />
        <AppText variant="title" style={{ marginTop: space.lg, textAlign: 'center' }}>
          Couldn't read this document
        </AppText>
        <AppText color={c.textMuted} style={{ marginTop: space.sm, textAlign: 'center', maxWidth: 360 }}>
          {message}
        </AppText>
      </View>
      <View style={{ gap: space.md, marginTop: space.xxxl }}>
        <Button label="Try again" onPress={onRetry} />
        <Button label="Choose another" kind="outline" onPress={onReset} />
      </View>
    </Screen>
  );
}

/* ───────── Review ───────── */

function Review({
  files,
  doc,
  note,
  onSaved,
  onRetake,
}: {
  files: PickedFile[];
  doc: Extracted;
  note?: string;
  onSaved: (d: StoredDocument) => void;
  onRetake: () => void;
}) {
  const c = useColors();
  const { members, refreshDocuments } = useAppData();
  const [member, setMember] = useState<string | undefined>(() => guessMemberId(members, doc.person_name));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const cat = categoryMeta[doc.category] ?? categoryMeta.other;
  const file = files[0];
  const isImage = file.mimeType.startsWith('image/');

  useEffect(() => {
    if (!member || !members.some((m) => m.id === member)) setMember(guessMemberId(members, doc.person_name));
  }, [members, member, doc.person_name]);

  async function save() {
    if (!member) return;
    setSaving(true);
    setSaveError(null);
    try {
      const { duplicate_of: _dup, ...details } = doc;
      const saved = await saveDocument(files, details, member, note, doc.folder);
      refreshDocuments();
      onSaved(saved);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not save. Please try again.');
      setSaving(false);
    }
  }

  const fields = [
    { label: 'Name on it', value: doc.person_name },
    { label: 'From', value: doc.issuer },
    { label: 'Date', value: formatDate(doc.document_date) },
    { label: 'Valid till', value: formatDate(doc.expiry_date) },
    { label: 'Amount', value: rupees(doc.amount) },
  ].filter((f): f is { label: string; value: string } => !!f.value);

  return (
    <Screen
      inTabs
      footer={
        <View style={{ flexDirection: 'row', gap: space.md }}>
          <Button label="Retake" kind="outline" onPress={onRetake} style={{ flex: 1 }} />
          <Button label={doc.duplicate_of ? 'Save anyway' : 'Save'} icon={Check} onPress={save} loading={saving} disabled={!member} style={{ flex: 2 }} />
        </View>
      }>
      {doc.duplicate_of ? (
        <Card style={[styles.dup, { backgroundColor: c.warningSoft, borderColor: c.warningSoft }]}>
          <Copy size={18} color={c.warning} />
          <View style={{ flex: 1 }}>
            <AppText variant="bodyStrong" color={c.warning}>
              Already saved
            </AppText>
            <AppText variant="caption" color={c.text}>
              This looks exactly like “{doc.duplicate_of.title}”. You can open that one instead.
            </AppText>
            <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
              <Button label="Open saved one" kind="outline" onPress={() => { onRetake(); router.push(`/document/${doc.duplicate_of!.id}`); }} style={{ flex: 1, minHeight: 44 }} />
            </View>
          </View>
        </Card>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.lg }}>
        <Sparkles size={16} color={c.primary} />
        <AppText variant="label" color={c.primary}>
          Here's what we read. You can edit any detail after saving.
        </AppText>
      </View>

      <View style={styles.reviewHead}>
        <View style={[styles.thumb, { backgroundColor: c.inset, borderColor: c.border }]}>
          {isImage ? (
            <Image source={{ uri: file.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : (
            <FileUp size={26} color={c.textFaint} />
          )}
        </View>
        <View style={{ flex: 1, gap: space.xs }}>
          <Tag label={cat.label} />
          <AppText variant="title">{doc.title}</AppText>
        </View>
      </View>
      {doc.summary ? (
        <AppText color={c.textMuted} style={{ marginTop: space.lg }}>
          {doc.summary}
        </AppText>
      ) : null}

      {fields.length > 0 && (
        <Group style={{ marginTop: space.xl }}>
          {fields.map((f) => (
            <FieldRow key={f.label} label={f.label} value={f.value} />
          ))}
        </Group>
      )}

      {doc.lab_values.length > 0 && (
        <>
          <SectionTitle title="Test results" style={{ marginTop: space.xxl }} />
          <Group>
            {doc.lab_values.map((v, i) => {
              const out = isOutOfRange(v.value, v.normal_range);
              return (
                <View key={`${v.test_name}-${i}`} style={styles.lab}>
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
          {doc.lab_values.some((v) => isOutOfRange(v.value, v.normal_range)) ? (
            <AppText variant="caption" color={c.textMuted} style={{ marginTop: space.sm }}>
              Ranges are as printed on the report. Please discuss results with your doctor.
            </AppText>
          ) : null}
        </>
      )}

      {doc.medicines.length > 0 && (
        <>
          <SectionTitle title="Medicines" style={{ marginTop: space.xxl }} />
          <Group>
            {doc.medicines.map((m, i) => (
              <View key={`${m.name}-${i}`} style={styles.lab}>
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

      <SectionTitle title="Whose document is this?" style={{ marginTop: space.xxl }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {members.map((m) => (
          <Chip
            key={m.id}
            label={memberLabel(m)}
            selected={m.id === member}
            onPress={() => setMember(m.id)}
            leading={<Avatar name={m.name} seed={m.id} size={28} />}
          />
        ))}
        <Chip label="Someone else" onPress={() => router.push('/member/new')} leading={<View style={styles.plus}><Plus size={16} color={c.text} /></View>} />
      </View>

      {saveError ? (
        <View style={{ marginTop: space.xl }}>
          <Banner text={saveError} />
        </View>
      ) : null}
    </Screen>
  );
}

/* ───────── Saved ───────── */

function Saved({ saved, onAnother }: { saved: StoredDocument; onAnother: () => void }) {
  const c = useColors();
  const { memberById } = useAppData();
  const own = useUserFolders().folders.find((f) => f.id === saved.folder);
  const who = memberById(saved.member_id);
  const folder = folderOf(saved.category);
  const [bg, fg] = useCategoryTint(folder.tint);
  const Icon = folder.icon;
  const open = (path: 'edit' | 'reminder' | null) => {
    onAnother();
    router.push(`/document/${saved.id}`);
    if (path) router.push({ pathname: `/document/[id]/${path}`, params: { id: saved.id } });
  };
  return (
    <Screen inTabs>
      <View style={{ alignItems: 'center', paddingTop: space.huge }}>
        <View style={[styles.done, { backgroundColor: bg }]}>
          <Icon size={30} color={fg} strokeWidth={2} />
        </View>
        <AppText variant="section" color={c.success} style={{ marginTop: space.xl }}>
          Saved
        </AppText>
        <AppText variant="title" style={{ marginTop: space.xs, textAlign: 'center' }}>
          Filed in {own?.name ?? folder.title}
        </AppText>
        <AppText color={c.textMuted} style={{ marginTop: space.sm, textAlign: 'center', maxWidth: 340 }}>
          “{saved.title}” · {who ? (who.relation === 'self' ? 'Yours' : who.name.split(' ')[0]) : 'Family'}
          {saved.expiry_date ? ` · valid till ${formatDate(saved.expiry_date)}` : ''}
        </AppText>
      </View>
      <View style={{ marginTop: space.xxxl, gap: space.md }}>
        <Button label="Open document" onPress={() => open(null)} />
        {saved.expiry_date ? <Button label="Remind me before it ends" icon={BellPlus} kind="outline" onPress={() => open('reminder')} /> : null}
        <Button label="Upload another" kind="ghost" onPress={onAnother} />
      </View>
      <Pressable onPress={() => open('edit')} accessibilityRole="button" style={{ alignSelf: 'center', marginTop: space.lg, padding: space.sm }}>
        <AppText variant="label" color={c.textMuted}>
          Wrong person or category? <AppText variant="label" color={c.primary}>Change it</AppText>
        </AppText>
      </Pressable>
    </Screen>
  );
}

function Batch({
  total,
  saved,
  skipped,
  queued,
  finished,
  onAnother,
}: {
  total: number;
  saved: StoredDocument[];
  skipped: string[];
  queued: number;
  finished: boolean;
  onAnother: () => void;
}) {
  const c = useColors();
  const handled = saved.length + skipped.length + queued;
  return (
    <Screen inTabs>
      <View style={{ alignItems: 'center', paddingTop: space.huge }}>
        <View style={[styles.done, { backgroundColor: finished ? c.primarySoft : c.inset }]}>
          {finished ? <Check size={30} color={c.onPrimarySoft} strokeWidth={2.2} /> : <ActivityIndicator color={c.primary} />}
        </View>
        <AppText variant="title" style={{ marginTop: space.xl, textAlign: 'center' }}>
          {finished ? `${saved.length} of ${total} documents saved` : `Reading ${Math.min(handled + 1, total)} of ${total}…`}
        </AppText>
        <AppText color={c.textMuted} style={{ marginTop: space.sm, textAlign: 'center', maxWidth: 340 }}>
          {finished
            ? 'Each one is filed in its own category. Open any to check the details.'
            : 'Each document is read and filed on its own. Please keep the app open.'}
        </AppText>
      </View>
      {saved.length ? (
        <Group style={{ marginTop: space.xxl }}>
          {saved.map((d) => {
            const folder = folderOf(d.category);
            return (
              <Pressable key={d.id} onPress={() => router.push(`/document/${d.id}`)} accessibilityRole="button" accessibilityLabel={`Open ${d.title}`}>
                {({ pressed }) => (
                  <View style={[styles.source, { minHeight: 60 }, pressed && { backgroundColor: c.inset }]}>
                    <View style={{ flex: 1 }}>
                      <AppText variant="bodyStrong" numberOfLines={1}>{d.title}</AppText>
                      <AppText variant="caption" color={c.textMuted}>{folder.title}</AppText>
                    </View>
                  </View>
                )}
              </Pressable>
            );
          })}
        </Group>
      ) : null}
      {queued ? <Banner tone="primary" text={`${queued} kept on this phone; they'll be filed when you're online.`} /> : null}
      {skipped.length ? (
        <Card style={{ marginTop: space.lg, gap: space.xs }}>
          <AppText variant="label" color={c.textMuted}>Not saved</AppText>
          {skipped.map((t, i) => (
            <AppText key={i} variant="caption">{t}</AppText>
          ))}
        </Card>
      ) : null}
      {finished ? (
        <View style={{ marginTop: space.xxl, gap: space.md }}>
          <Button label="Upload more" onPress={onAnother} />
          <Button label="See all documents" kind="ghost" onPress={() => { onAnother(); router.navigate('/documents'); }} />
        </View>
      ) : null}
    </Screen>
  );
}

function Queued({ count, onAnother }: { count: number; onAnother: () => void }) {
  const c = useColors();
  return (
    <Screen inTabs>
      <View style={{ alignItems: 'center', paddingTop: space.huge }}>
        <View style={[styles.done, { backgroundColor: c.primarySoft }]}>
          <CloudUpload size={30} color={c.onPrimarySoft} strokeWidth={2} />
        </View>
        <AppText variant="section" color={c.primary} style={{ marginTop: space.xl }}>
          Kept on this phone
        </AppText>
        <AppText variant="title" style={{ marginTop: space.xs, textAlign: 'center' }}>
          {"We'll file it when you're online"}
        </AppText>
        <AppText color={c.textMuted} style={{ marginTop: space.sm, textAlign: 'center', maxWidth: 340 }}>
          {"You're offline right now. "}
          {count > 1 ? `These ${count} pages are` : 'This document is'} safe on your phone and will be read and filed on its own as soon as the internet is back.
        </AppText>
      </View>
      <View style={{ marginTop: space.xxxl, gap: space.md }}>
        <Button label="Add another" onPress={onAnother} />
        <Button label="Go to Home" kind="ghost" onPress={() => { onAnother(); router.navigate('/'); }} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  camera: { padding: space.xxl, minHeight: 200, justifyContent: 'flex-end' },
  cameraIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  source: { flexDirection: 'row', alignItems: 'center', gap: space.lg, paddingHorizontal: space.lg, paddingVertical: space.lg, minHeight: 72 },
  sourceIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  tip: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.lg },
  privacy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, marginTop: space.xl },
  dup: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start', marginBottom: space.xl },
  previewFrame: { width: 200, height: 260, borderRadius: radius.lg, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  preview: { width: '100%', height: '100%' },
  reviewHead: { flexDirection: 'row', gap: space.lg, alignItems: 'center' },
  thumb: { width: 64, height: 84, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  lab: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 60 },
  plus: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  page: { width: 132, height: 176, borderRadius: radius.md, overflow: 'hidden' },
  pageNo: { position: 'absolute', left: 8, top: 8, borderRadius: 10, minWidth: 20, height: 20, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  pageX: { position: 'absolute', right: 8, top: 8, width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  addMore: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, minHeight: 52, marginTop: space.lg, borderRadius: radius.pill, borderWidth: 1 },
  caption: {
    marginTop: space.md,
    minHeight: 52,
    maxHeight: 120,
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingHorizontal: space.lg,
    paddingTop: 14,
    paddingBottom: 14,
    fontFamily: font.regular,
    fontSize: 16,
    lineHeight: 22,
    textAlignVertical: 'top',
    outlineStyle: 'none',
  } as object,
  option: { flexDirection: 'row', alignItems: 'center', gap: space.lg, minHeight: 64, paddingHorizontal: space.sm, borderRadius: radius.md },
  optionIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  addPage: { borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: space.xs },
  done: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
});
