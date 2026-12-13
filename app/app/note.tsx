import { router } from 'expo-router';
import { BellRing, Check, CircleCheck, HeartPulse, ImageIcon, Mic, NotebookPen, Square, TriangleAlert } from '@/components/icons';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AddMediaButtons, MAX_MEDIA, PickedTile, pickMedia } from '@/components/MediaGallery';
import { Header, Screen } from '@/components/Screen';
import { AppText, Avatar, Banner, Button, Chip, done, tap } from '@/components/ui';
import { addMedia, addNote, type NoteResult, type PickedFile } from '@/lib/api';
import { categoryMeta, memberLabel } from '@/lib/documents';
import { useDraft } from '@/lib/drafts';
import { useT } from '@/lib/i18n';
import { useAppData } from '@/lib/store';
import { useVoiceQuestion } from '@/lib/voice';
import { elevation, font, radius, space, useColors } from '@/theme';

/** Tell CareKagaz something to keep. The AI files it in the right category,
 * fills the emergency card when it fits, and sets a reminder if you ask. */
export default function WriteNote() {
  const c = useColors();
  const { t, lang } = useT();
  const { members, reminderTime, refreshDocuments, refresh } = useAppData();
  const [text, setText, clearText] = useDraft('note', true);
  const [who, setWho] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<NoteResult | null>(null);
  // Photos and videos picked to go with the note; uploaded right after it's saved.
  const [media, setMedia] = useState<PickedFile[]>([]);
  const [mediaNote, setMediaNote] = useState<{ ok: boolean; count: number } | null>(null);

  const onHeard = useCallback((heard: string) => setText(text ? `${text.trim()} ${heard}` : heard), [text, setText]);
  const voice = useVoiceQuestion(onHeard, setError);

  async function save() {
    const value = text.trim();
    if (value.length < 2 || saving) return;
    tap();
    setSaving(true);
    setError(null);
    try {
      const r = await addNote(value, { memberId: who, language: lang, reminderTime });
      let attached: { ok: boolean; count: number } | null = null;
      if (media.length) {
        try {
          r.document = await addMedia(r.document.id, media);
          attached = { ok: true, count: media.length };
        } catch {
          attached = { ok: false, count: media.length };
        }
      }
      done();
      clearText();
      setMedia([]);
      setMediaNote(attached);
      setResult(r);
      refreshDocuments();
      if (r.emergency_updated) refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  if (result) {
    const doc = result.document;
    const Icon = categoryMeta[doc.category]?.icon ?? NotebookPen;
    return (
      <Screen
        footer={
          <View style={{ gap: space.sm }}>
            <Button label={t('note.open')} onPress={() => router.replace(`/document/${doc.id}`)} />
            <Button label={t('note.another')} kind="ghost" onPress={() => setResult(null)} />
          </View>
        }>
        <Header title="" back />
        <View style={{ alignItems: 'center', marginTop: space.xl }}>
          <View style={[styles.okMark, { backgroundColor: c.primarySoft }]}>
            <CircleCheck size={30} color={c.primary} />
          </View>
          <AppText variant="title" style={{ textAlign: 'center', marginTop: space.lg }}>
            {t('ask.saved')}
          </AppText>
          <AppText color={c.textMuted} style={{ textAlign: 'center', marginTop: space.sm, maxWidth: 320 }}>
            {result.confirmation}
          </AppText>
        </View>

        <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 1)]}>
          <View style={styles.cardHead}>
            <View style={[styles.catIcon, { backgroundColor: c.goldSoft }]}>
              <Icon size={18} color={c.gold} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText variant="bodyStrong">{doc.title}</AppText>
              <AppText variant="caption" color={c.textMuted}>
                {categoryMeta[doc.category]?.label}
              </AppText>
            </View>
          </View>
          {result.details.map((d, i) => (
            <View key={`${d.label}${i}`} style={[styles.detail, { borderTopColor: c.border }]}>
              <AppText variant="caption" color={c.textMuted}>
                {d.label}
              </AppText>
              <AppText style={{ fontFamily: font.semibold, fontSize: 16 }} selectable>
                {d.value}
              </AppText>
            </View>
          ))}
        </View>

        {result.emergency_updated ? <Extra icon={HeartPulse} text={t('note.emergency')} /> : null}
        {result.reminder ? <Extra icon={BellRing} text={t('note.reminder')} /> : null}
        {mediaNote?.ok ? <Extra icon={ImageIcon} text={`${mediaNote.count} ${mediaNote.count === 1 ? 'photo or video' : 'photos and videos'} attached.`} /> : null}
        {mediaNote && !mediaNote.ok ? (
          <Extra icon={TriangleAlert} text="The note is saved, but the photos or videos couldn't be added. Open the note and add them again." />
        ) : null}
      </Screen>
    );
  }

  const listening = voice.state === 'listening';
  return (
    <Screen
      footer={<Button label={saving ? t('note.saving') : t('note.save')} icon={Check} onPress={save} loading={saving} disabled={text.trim().length < 2} />}>
      <Header title={t('note.title')} back subtitle={t('note.sub')} />

      <View style={[styles.editor, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 1)]}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={t('note.placeholder')}
          placeholderTextColor={c.textFaint}
          selectionColor={c.primary}
          multiline
          autoFocus
          maxLength={2000}
          textAlignVertical="top"
          accessibilityLabel={t('note.title')}
          style={[styles.input, { color: c.text }]}
        />
        <View style={styles.editorFoot}>
          <AppText variant="caption" color={c.textFaint} style={{ flex: 1 }}>
            {voice.state === 'thinking' ? t('ask.understanding') : listening ? t('ask.listening') : `${text.length}/2000`}
          </AppText>
          <Pressable
            onPress={() => {
              tap();
              if (listening) voice.stop();
              else if (voice.state === 'idle') voice.start();
            }}
            disabled={voice.state === 'thinking'}
            accessibilityRole="button"
            accessibilityLabel={listening ? 'Stop' : 'Speak the note'}
            style={[styles.mic, { backgroundColor: listening ? c.danger : c.primarySoft }]}>
            {voice.state === 'thinking' ? (
              <ActivityIndicator size="small" color={c.primary} />
            ) : listening ? (
              <Square size={14} color="#FFFFFF" fill="#FFFFFF" />
            ) : (
              <Mic size={18} color={c.onPrimarySoft} />
            )}
          </Pressable>
        </View>
      </View>
      <AppText variant="caption" color={c.textMuted} style={{ marginTop: space.md }}>
        {t('note.examples')}
      </AppText>

      <AppText variant="label" color={c.textMuted} style={{ marginTop: space.xxl, marginBottom: space.sm }}>
        Photos & videos (optional)
      </AppText>
      {media.length ? (
        <View style={[styles.chips, { marginBottom: space.md }]}>
          {media.map((f, i) => (
            <PickedTile key={`${f.uri}${i}`} file={f} onRemove={() => setMedia(media.filter((_, j) => j !== i))} />
          ))}
        </View>
      ) : null}
      {media.length < MAX_MEDIA ? (
        <AddMediaButtons
          disabled={saving}
          onPick={async (from) => {
            const picked = await pickMedia(from, MAX_MEDIA - media.length);
            setError(picked.error ?? null);
            if (picked.files.length) setMedia([...media, ...picked.files]);
          }}
        />
      ) : null}

      {members.length > 1 ? (
        <>
          <AppText variant="label" color={c.textMuted} style={{ marginTop: space.xxl, marginBottom: space.sm }}>
            {t('note.about')}
          </AppText>
          <View style={styles.chips}>
            <Chip label={t('note.auto')} selected={who === null} onPress={() => setWho(null)} />
            {members.map((m) => (
              <Chip key={m.id} label={memberLabel(m)} selected={who === m.id} onPress={() => setWho(m.id)} leading={<Avatar name={m.name} seed={m.id} size={26} />} />
            ))}
          </View>
        </>
      ) : null}

      {error ? (
        <View style={{ marginTop: space.lg }}>
          <Banner text={error} />
        </View>
      ) : null}
    </Screen>
  );
}

function Extra({ icon: Icon, text }: { icon: typeof Check; text: string }) {
  const c = useColors();
  return (
    <View style={[styles.extra, { backgroundColor: c.primarySoft }]}>
      <Icon size={18} color={c.onPrimarySoft} />
      <AppText variant="label" color={c.onPrimarySoft} style={{ flex: 1 }}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  editor: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, marginTop: space.sm },
  input: { minHeight: 150, fontFamily: font.regular, fontSize: 17, lineHeight: 25, outlineStyle: 'none' } as object,
  editorFoot: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.sm },
  mic: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  okMark: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  card: { marginTop: space.xxl, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  catIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  detail: { paddingHorizontal: space.lg, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, gap: 2 },
  extra: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.md, marginTop: space.md },
});
