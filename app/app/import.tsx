import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { AlertCircle, Check, ClipboardPaste, Copy, FolderOpen, Link2, Search, X } from '@/components/icons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Header, Screen } from '@/components/Screen';
import { AppText, Banner, Button, Card, done, Group, tap } from '@/components/ui';
import { findInLink, importItem, type ImportItem, type ImportList, type StoredDocument } from '@/lib/api';
import { folderOf } from '@/lib/folders';
import { clearDraft, useDraft } from '@/lib/drafts';
import { useAppData } from '@/lib/store';
import { elevation, font, radius, space, useCategoryTint, useColors } from '@/theme';

type Status =
  | { kind: 'waiting' }
  | { kind: 'working' }
  | { kind: 'saved'; doc: StoredDocument }
  | { kind: 'duplicate'; title: string }
  | { kind: 'failed'; message: string };

type Row = ImportItem & { pick: boolean; status: Status };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Paste a Drive folder/file, Google Doc or PDF link; every document is read and filed. */
export default function ImportFromLink() {
  const c = useColors();
  const params = useLocalSearchParams<{ url?: string }>();
  const { refreshDocuments } = useAppData();
  // A pasted link survives going back by mistake.
  const [url, setUrl, clearUrl] = useDraft('import', !params.url);
  const [finding, setFinding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<ImportList | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [phase, setPhase] = useState<'pick' | 'running' | 'done'>('pick');
  const stop = useRef(false);

  useEffect(() => {
    if (params.url) setUrl(params.url);
    if (params.url) find(params.url);
  }, [params.url]); // eslint-disable-line react-hooks/exhaustive-deps

  async function paste() {
    tap();
    const text = (await Clipboard.getStringAsync()).trim();
    if (text) {
      setUrl(text);
      setError(null);
    }
  }

  async function find(link = url) {
    if (!link.trim()) return;
    setFinding(true);
    setError(null);
    setFound(null);
    try {
      const list = await findInLink(link.trim());
      setFound(list);
      setRows(list.items.map((i) => ({ ...i, pick: true, status: { kind: 'waiting' } })));
      setPhase('pick');
      if (!list.items.length) setError('No PDFs or photos in this link.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this link.');
    } finally {
      setFinding(false);
    }
  }

  const set = (i: number, status: Status) => setRows((r) => r.map((x, k) => (k === i ? { ...x, status } : x)));

  async function run() {
    tap();
    stop.current = false;
    setPhase('running');
    const list = rows;
    for (let i = 0; i < list.length; i++) {
      if (stop.current) break;
      if (!list[i].pick) continue;
      set(i, { kind: 'working' });
      for (let attempt = 0; ; attempt++) {
        try {
          const r = await importItem(list[i].source);
          if (r.status === 'saved' && r.document) set(i, { kind: 'saved', doc: r.document });
          else set(i, { kind: 'duplicate', title: r.duplicate_of?.title ?? 'this document' });
          break;
        } catch (e) {
          const status = (e as { status?: number }).status;
          // The free AI is sometimes busy: wait and try once more.
          if (attempt === 0 && (status === 503 || status === 502 || status === undefined)) {
            await wait(4000);
            continue;
          }
          set(i, { kind: 'failed', message: e instanceof Error ? e.message : 'Could not import.' });
          break;
        }
      }
    }
    await refreshDocuments();
    clearDraft('import');
    setPhase('done');
    done();
  }

  const picked = rows.filter((r) => r.pick);
  const finished = rows.filter((r) => r.pick && !['waiting', 'working'].includes(r.status.kind)).length;
  const saved = rows.filter((r) => r.status.kind === 'saved').length;
  const dupes = rows.filter((r) => r.status.kind === 'duplicate').length;
  const failed = rows.filter((r) => r.status.kind === 'failed').length;

  return (
    <Screen
      footer={
        found && rows.length ? (
          phase === 'pick' ? (
            <Button
              label={`Import ${picked.length} ${picked.length === 1 ? 'document' : 'documents'}`}
              icon={Check}
              disabled={!picked.length}
              onPress={run}
            />
          ) : phase === 'running' ? (
            <Button label="Stop after this one" kind="outline" icon={X} onPress={() => (stop.current = true)} />
          ) : (
            <View style={{ flexDirection: 'row', gap: space.md }}>
              <Button label="Import more" kind="outline" onPress={() => { setFound(null); setRows([]); clearUrl(); setPhase('pick'); }} style={{ flex: 1 }} />
              <Button label="See categories" onPress={() => router.navigate('/documents')} style={{ flex: 1 }} />
            </View>
          )
        ) : undefined
      }>
      <Header title="Import from a link" back subtitle="A Google Drive folder or file, Google Docs, Dropbox, or any PDF link. Each document is read and filed by itself." />

      {phase === 'pick' ? (
        <>
          <View style={[styles.field, { backgroundColor: c.surface, borderColor: error ? c.danger : c.border }, elevation(c, 1)]}>
            <Link2 size={20} color={c.textMuted} />
            <TextInput
              value={url}
              onChangeText={(t) => {
                setUrl(t);
                setError(null);
              }}
              placeholder="Paste a link"
              placeholderTextColor={c.textFaint}
              selectionColor={c.primary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="search"
              onSubmitEditing={() => find()}
              style={[styles.input, { color: c.text }]}
              accessibilityLabel="Link to import"
            />
            {url ? (
              <Pressable onPress={() => setUrl('')} hitSlop={10} accessibilityLabel="Clear link">
                <X size={18} color={c.textMuted} />
              </Pressable>
            ) : (
              <Pressable onPress={paste} hitSlop={8} accessibilityRole="button" style={[styles.paste, { backgroundColor: c.primarySoft }]}>
                <ClipboardPaste size={15} color={c.onPrimarySoft} />
                <AppText variant="label" color={c.onPrimarySoft} style={{ fontFamily: font.semibold }}>
                  Paste
                </AppText>
              </Pressable>
            )}
          </View>
          {!found ? (
            <Button label="Find documents" icon={Search} loading={finding} disabled={!url.trim()} onPress={() => find()} style={{ marginTop: space.md }} />
          ) : null}
          {error ? (
            <View style={{ marginTop: space.md }}>
              <Banner text={error} />
            </View>
          ) : null}
        </>
      ) : null}

      {found && rows.length ? (
        <>
          <View style={styles.summary}>
            <FolderOpen size={18} color={c.gold} />
            <AppText variant="bodyStrong" style={{ flex: 1 }}>
              {phase === 'pick'
                ? `${found.title}: ${rows.length} ${rows.length === 1 ? 'document' : 'documents'}`
                : phase === 'running'
                  ? `Importing ${Math.min(finished + 1, picked.length)} of ${picked.length}…`
                  : `Done: ${saved} filed${dupes ? ` · ${dupes} already saved` : ''}${failed ? ` · ${failed} failed` : ''}`}
            </AppText>
          </View>
          {phase !== 'pick' ? (
            <View style={[styles.track, { backgroundColor: c.inset }]}>
              <View style={[styles.bar, { backgroundColor: c.primary, width: `${picked.length ? (finished / picked.length) * 100 : 0}%` }]} />
            </View>
          ) : null}
          <Group style={{ marginTop: space.md }}>
            {rows.map((r, i) => (
              <ItemRow
                key={r.source}
                row={r}
                editable={phase === 'pick'}
                onToggle={() => setRows((all) => all.map((x, k) => (k === i ? { ...x, pick: !x.pick } : x)))}
              />
            ))}
          </Group>
          {found.skipped.length ? (
            <AppText variant="caption" color={c.textMuted} style={{ marginTop: space.md }}>
              Skipped {found.skipped.length} {found.skipped.length === 1 ? 'file' : 'files'} that aren&apos;t PDFs or photos
              {found.skipped.length <= 3 ? `: ${found.skipped.join(', ')}` : ''}.
            </AppText>
          ) : null}
        </>
      ) : null}

      {!found ? <HowTo /> : null}
    </Screen>
  );
}

function ItemRow({ row, editable, onToggle }: { row: Row; editable: boolean; onToggle: () => void }) {
  const c = useColors();
  const s = row.status;
  const folder = s.kind === 'saved' ? folderOf(s.doc.category) : null;
  const [bg, fg] = useCategoryTint(folder?.tint ?? 'other');
  const title = s.kind === 'saved' ? s.doc.title : row.name;
  const line =
    s.kind === 'saved'
      ? `Filed in ${folder!.title}`
      : s.kind === 'duplicate'
        ? `Already saved as “${s.title}”`
        : s.kind === 'failed'
          ? s.message
          : s.kind === 'working'
            ? 'Reading…'
            : editable
              ? row.pick
                ? 'Will be imported'
                : 'Left out'
              : 'Waiting';
  const Icon = folder?.icon;
  return (
    <Pressable onPress={editable ? onToggle : undefined} disabled={!editable} accessibilityRole={editable ? 'checkbox' : undefined} accessibilityState={{ checked: row.pick }}>
      <View style={[styles.row, !row.pick && { opacity: 0.5 }]}>
        <View style={[styles.state, { backgroundColor: s.kind === 'saved' ? bg : c.inset }]}>
          {s.kind === 'working' ? (
            <ActivityIndicator size="small" color={c.primary} />
          ) : s.kind === 'saved' && Icon ? (
            <Icon size={18} color={fg} />
          ) : s.kind === 'duplicate' ? (
            <Copy size={17} color={c.textMuted} />
          ) : s.kind === 'failed' ? (
            <AlertCircle size={18} color={c.danger} />
          ) : editable ? (
            <View style={[styles.check, { borderColor: row.pick ? c.primary : c.border, backgroundColor: row.pick ? c.primary : 'transparent' }]}>
              {row.pick ? <Check size={13} color={c.onPrimary} strokeWidth={3} /> : null}
            </View>
          ) : (
            <View style={[styles.dot, { backgroundColor: c.textFaint }]} />
          )}
        </View>
        <View style={{ flex: 1 }}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {title}
          </AppText>
          <AppText variant="caption" numberOfLines={2} color={s.kind === 'failed' ? c.danger : s.kind === 'saved' ? fg : c.textMuted}>
            {line}
          </AppText>
        </View>
      </View>
    </Pressable>
  );
}

function HowTo() {
  const c = useColors();
  const steps = ['Open the folder or file in Google Drive', 'Tap Share, then set General access to “Anyone with the link”', 'Tap Copy link, then come back and tap Paste'];
  return (
    <Card style={{ marginTop: space.xxl }}>
      <AppText variant="section" color={c.textMuted}>
        From Google Drive
      </AppText>
      {steps.map((t, i) => (
        <View key={t} style={styles.step}>
          <View style={[styles.num, { backgroundColor: c.goldSoft }]}>
            <AppText variant="caption" color={c.gold} style={{ fontFamily: font.bold }}>
              {i + 1}
            </AppText>
          </View>
          <AppText color={c.text} style={{ flex: 1 }}>
            {t}
          </AppText>
        </View>
      ))}
      <AppText variant="caption" color={c.textMuted} style={{ marginTop: space.md }}>
        Up to 50 PDFs, photos and Google Docs at a time, including folders inside the folder. Files you already saved are skipped.
      </AppText>
    </Card>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingLeft: space.lg,
    paddingRight: 8,
    minHeight: 56,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  input: { flex: 1, fontFamily: font.regular, fontSize: 16, paddingVertical: space.md, outlineStyle: 'none' } as object,
  paste: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, minHeight: 38, borderRadius: radius.pill },
  summary: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xl },
  track: { height: 6, borderRadius: 3, marginTop: space.md, overflow: 'hidden' },
  bar: { height: 6, borderRadius: 3 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 64 },
  state: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  check: { width: 22, height: 22, borderRadius: 7, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.md },
  num: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
});
