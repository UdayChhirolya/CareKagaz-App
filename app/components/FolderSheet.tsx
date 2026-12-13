// Sheets for your own folders: name one (new or rename), or pick where a
// document goes.
import { Check, Folder, FolderPlus, Sparkles } from '@/components/icons';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { AppText, Banner, Button, tap } from '@/components/ui';
import type { UserFolder } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { font, radius, space, useColors } from '@/theme';

/** A sheet that rises from the bottom; tap outside to close. */
export function BottomSheet({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const c = useColors();
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close">
          <Pressable style={[styles.sheet, { backgroundColor: c.surface }]} onPress={() => {}}>
            <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.xl }}>
              {children}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Type a folder's name. `start` is the current name when renaming. */
export function FolderNameSheet({ start = '', onClose, onSave }: { start?: string; onClose: () => void; onSave: (name: string) => Promise<unknown> }) {
  const { t } = useT();
  return (
    <TextSheet
      title={start ? t('folders.rename') : t('folders.new')}
      label={t('folders.name')}
      placeholder={t('folders.placeholder')}
      saveLabel={start ? t('folders.save') : t('folders.create')}
      start={start}
      maxLength={40}
      onClose={onClose}
      onSave={onSave}
    />
  );
}

/** Which documents should go into this folder by themselves. */
export function RuleSheet({ folder, onClose, onSave }: { folder: string; onClose: () => void; onSave: (what: string) => Promise<unknown> }) {
  const { t } = useT();
  return (
    <TextSheet
      title={t('rules.addTitle', { folder })}
      label={t('rules.what')}
      placeholder={t('rules.placeholder')}
      saveLabel={t('folders.save')}
      maxLength={200}
      multiline
      onClose={onClose}
      onSave={onSave}
    />
  );
}

function TextSheet({
  title,
  label,
  placeholder,
  saveLabel,
  start = '',
  maxLength,
  multiline,
  onClose,
  onSave,
}: {
  title: string;
  label: string;
  placeholder: string;
  saveLabel: string;
  start?: string;
  maxLength: number;
  multiline?: boolean;
  onClose: () => void;
  onSave: (text: string) => Promise<unknown>;
}) {
  const c = useColors();
  const { t } = useT();
  const [name, setName] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = name.trim();

  async function save() {
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(clean);
      tap();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Please try again.');
      setBusy(false);
    }
  }

  return (
    <BottomSheet onClose={onClose}>
      <AppText variant="heading">{title}</AppText>
      <AppText variant="label" color={c.textMuted} style={{ marginTop: space.lg, marginBottom: space.sm }}>
        {label}
      </AppText>
      <TextInput
        value={name}
        onChangeText={setName}
        autoFocus
        maxLength={maxLength}
        multiline={multiline}
        placeholder={placeholder}
        placeholderTextColor={c.textFaint}
        selectionColor={c.primary}
        returnKeyType="done"
        blurOnSubmit
        onSubmitEditing={save}
        accessibilityLabel={label}
        style={[styles.input, multiline && styles.multi, { backgroundColor: c.inset, color: c.text, borderColor: c.border }]}
      />
      {error ? (
        <View style={{ marginTop: space.md }}>
          <Banner text={error} />
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.md, marginTop: space.xl }}>
        <Button label={t('common.cancel')} kind="outline" onPress={onClose} style={{ flex: 1 }} />
        <Button
          label={saveLabel}
          onPress={save}
          loading={busy}
          disabled={!clean || clean === start}
          style={{ flex: 1 }}
        />
      </View>
    </BottomSheet>
  );
}

/** Choose which of your folders a document goes in (or back to its category). */
export function MoveToFolderSheet({
  folders,
  current,
  onClose,
  onPick,
  onNew,
}: {
  folders: UserFolder[];
  current: string | null;
  onClose: () => void;
  onPick: (folderId: string | null) => void;
  onNew: () => void;
}) {
  const c = useColors();
  const { t } = useT();
  const option = (key: string, label: string, Icon: typeof Folder, on: boolean, press: () => void) => (
    <Pressable
      key={key}
      onPress={press}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => [styles.option, { backgroundColor: pressed ? c.insetPressed : on ? c.primarySoft : 'transparent' }]}>
      <Icon size={20} color={on ? c.primary : c.textMuted} />
      <AppText variant={on ? 'bodyStrong' : 'body'} style={{ flex: 1 }} numberOfLines={1}>
        {label}
      </AppText>
      {on ? <Check size={18} color={c.primary} /> : null}
    </Pressable>
  );
  return (
    <BottomSheet onClose={onClose}>
      <AppText variant="heading" style={{ marginBottom: space.md }}>
        {t('folders.moveTo')}
      </AppText>
      {option('auto', t('folders.auto'), Sparkles, !current, () => onPick(null))}
      {folders.map((f) => option(f.id, f.name, Folder, current === f.id, () => onPick(f.id)))}
      {option('new', t('folders.new'), FolderPlus, false, onNew)}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { width: '100%', maxWidth: 480, maxHeight: '92%', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  input: {
    minHeight: 52,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.lg,
    fontFamily: font.regular,
    fontSize: 16,
    outlineStyle: 'none',
  } as object,
  multi: { minHeight: 88, paddingTop: 14, textAlignVertical: 'top' },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingHorizontal: space.md, borderRadius: radius.md },
});
