import { router, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, ChevronRight, Pencil, Plus, Search, Sparkles, Star, Trash2, X } from '@/components/icons';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { DocThumb } from '@/components/paper';
import { CategoryGrid } from '@/components/categories';
import { FolderNameSheet, RuleSheet } from '@/components/FolderSheet';
import { Header, Screen } from '@/components/Screen';
import { AppText, Avatar, Banner, bump, Chip, Group, IconButton, Row, Tag, warn } from '@/components/ui';
import { searchDocuments, type DocumentSummary } from '@/lib/api';
import { categoryMeta, daysUntil, dueText, formatDate, memberLabel, rupees, urgency } from '@/lib/documents';
import { folderByKey, folderCounts } from '@/lib/folders';
import { useT } from '@/lib/i18n';
import type { StringKey } from '@/lib/strings';
import { useAppData } from '@/lib/store';
import { useUserFolders } from '@/lib/userFolders';
import { elevation, font, radius, space, useColors } from '@/theme';

export default function Documents() {
  const c = useColors();
  const { t } = useT();
  const params = useLocalSearchParams<{ member?: string; folder?: string }>();
  const { documents, documentsState, members, memberById, error, refresh, vault } = useAppData();
  const own = useUserFolders();
  const canAdd = !vault || vault.can_add;
  const canDelete = !vault || vault.can_delete;
  // the name sheet: making a new folder, or renaming the open one
  const [naming, setNaming] = useState<'new' | 'rename' | 'rule' | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [member, setMember] = useState<string | 'all'>(params.member ?? 'all');
  const [query, setQuery] = useState('');
  const [folder, setFolder] = useState<string | null>(params.folder ?? null);
  const [all, setAll] = useState(false);
  const open = folderByKey(folder, own.folders);
  const counts = useMemo(() => folderCounts(documents, own.folders), [documents, own.folders]);
  const [pulling, setPulling] = useState(false);

  useEffect(() => {
    if (params.member) setMember(params.member);
  }, [params.member]);
  useEffect(() => {
    if (params.folder) setFolder(params.folder);
  }, [params.folder]);

  const q = query.trim().toLowerCase();
  // Words inside the document (full text, Hindi or English) come from the
  // server a moment after typing stops; titles match instantly.
  const [deep, setDeep] = useState<{ q: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (q.length < 2) return;
    const t = setTimeout(() => {
      searchDocuments(q)
        .then((ids) => setDeep({ q, ids: new Set(ids) }))
        .catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [q]);
  const deepIds = deep && deep.q === q ? deep.ids : null;
  // The grid shows until a category is opened, "All" is tapped, or a search starts.
  const listing = !!open || all || !!q || !!params.member;
  const shown = useMemo(
    () =>
      documents.filter(
        (d) =>
          (member === 'all' || d.member_id === member) &&
          (!open || open.match(d)) &&
          (!q ||
            deepIds?.has(d.id) ||
            [d.title, d.issuer, d.note, d.keywords, categoryMeta[d.category]?.label].some((s) => s?.toLowerCase().includes(q))),
      ),
    [documents, member, q, open, deepIds],
  );

  async function removeFolder() {
    if (!open?.own) return;
    const ask = `${t('folders.delete')}: “${open.title}”?`;
    const ok =
      Platform.OS === 'web'
        ? window.confirm(`${ask}\n\n${t('folders.deleteAsk')}`)
        : await new Promise<boolean>((resolve) =>
            Alert.alert(ask, t('folders.deleteAsk'), [
              { text: t('common.cancel'), style: 'cancel', onPress: () => resolve(false) },
              { text: t('folders.delete'), style: 'destructive', onPress: () => resolve(true) },
            ]),
          );
    if (!ok) return;
    setFolderError(null);
    try {
      await own.remove(open.own);
      warn();
      back();
      refresh();
    } catch (e) {
      setFolderError(e instanceof Error ? e.message : 'Could not delete. Please try again.');
    }
  }

  const back = () => {
    setFolder(null);
    setAll(false);
    setMember('all');
    router.setParams({ folder: undefined, member: undefined });
  };

  return (
    <Screen
      onRefresh={async () => {
        setPulling(true);
        await Promise.all([refresh(), own.reload()]);
        setPulling(false);
        bump();
      }}
      refreshing={pulling}>
      {listing && !q ? (
        <Pressable onPress={back} accessibilityRole="button" hitSlop={8} style={styles.back}>
          <ChevronLeft size={20} color={c.primary} />
          <AppText variant="label" color={c.primary}>
            {t('cats.allCategories')}
          </AppText>
        </Pressable>
      ) : null}
      <Header
        title={open ? (open.own ? open.title : t(`folder.${open.key}` as StringKey)) : all ? t('cats.all') : t('cats.title')}
        subtitle={
          open || all
            ? shown.length === 1 ? t('cats.countOne') : t('cats.count', { n: shown.length })
            : documents.length
              ? t('cats.sub')
              : undefined
        }
        right={
          open?.own ? (
            <View style={{ flexDirection: 'row', marginRight: -space.sm }}>
              {canAdd ? <IconButton icon={Pencil} label={t('folders.rename')} onPress={() => setNaming('rename')} /> : null}
              {canDelete ? <IconButton icon={Trash2} label={t('folders.delete')} onPress={removeFolder} /> : null}
            </View>
          ) : undefined
        }
      />
      {folderError ? (
        <View style={{ marginBottom: space.lg }}>
          <Banner text={folderError} />
        </View>
      ) : null}
      {open?.own && !q ? (
        <View style={[styles.rules, { backgroundColor: c.surface, borderColor: c.border }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Sparkles size={16} color={c.primary} />
            <AppText variant="bodyStrong" style={{ flex: 1 }}>
              {t('rules.title')}
            </AppText>
          </View>
          {own.rules
            .filter((r) => r.folder_id === open.own)
            .map((r) => (
              <View key={r.id} style={[styles.rule, { backgroundColor: c.primarySoft }]}>
                <AppText color={c.onPrimarySoft} style={{ flex: 1 }}>
                  {r.what}
                </AppText>
                {canAdd ? (
                  <Pressable
                    onPress={() => own.removeRule(r.id).catch((e) => setFolderError(e instanceof Error ? e.message : 'Could not remove.'))}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={t('rules.remove')}>
                    <X size={16} color={c.onPrimarySoft} />
                  </Pressable>
                ) : null}
              </View>
            ))}
          <AppText variant="caption" color={c.textMuted}>
            {t('rules.hint')}
          </AppText>
          {canAdd ? (
            <Pressable onPress={() => setNaming('rule')} accessibilityRole="button" hitSlop={6} style={styles.addRule}>
              <Plus size={16} color={c.primary} />
              <AppText variant="label" color={c.primary}>
                {t('rules.add')}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={[styles.search, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 1)]}>
        <Search size={20} color={c.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('cats.search')}
          placeholderTextColor={c.textFaint}
          selectionColor={c.primary}
          style={[styles.searchInput, { color: c.text }]}
          returnKeyType="search"
          accessibilityLabel={t('cats.search')}
        />
        {query ? (
          <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Clear search">
            <X size={18} color={c.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {listing && members.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginHorizontal: -space.xl, marginTop: space.md }}
          contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.xl }}>
          <Chip label={t('cats.everyone')} selected={member === 'all'} onPress={() => setMember('all')} />
          {members.map((m) => (
            <Chip
              key={m.id}
              label={memberLabel(m)}
              selected={member === m.id}
              onPress={() => setMember(m.id)}
              leading={<Avatar name={m.name} seed={m.id} size={28} />}
            />
          ))}
        </ScrollView>
      )}

      <View style={{ marginTop: space.xl }}>
        {documentsState === 'loading' && <ActivityIndicator color={c.primary} style={{ marginTop: space.xxxl }} />}
        {documentsState === 'error' && error ? <Banner text={error} action={t('common.retry')} onAction={refresh} /> : null}

        {documentsState === 'ready' && !listing && (
          <>
            <CategoryGrid items={counts} onPick={(k) => setFolder(k)} onNew={canAdd ? () => setNaming('new') : undefined} />
            {documents.length > 0 ? (
              <Pressable onPress={() => setAll(true)} accessibilityRole="button" style={[styles.allRow, { borderColor: c.border }]}>
                <AppText variant="bodyStrong" style={{ flex: 1 }}>
                  {t('cats.all')}
                </AppText>
                <AppText color={c.textMuted}>{documents.length}</AppText>
                <ChevronRight size={18} color={c.textFaint} />
              </Pressable>
            ) : (
              <AppText color={c.textMuted} style={{ textAlign: 'center', marginTop: space.xxl }}>
                {t('cats.empty')}
              </AppText>
            )}
          </>
        )}

        {documentsState === 'ready' && listing && shown.length === 0 && (
          <AppText color={c.textMuted} style={{ textAlign: 'center', marginTop: space.xxl }}>
            {q ? t('cats.noMatch', { q: query }) : open?.own ? t('folders.emptyOpen') : t('cats.nothing')}
          </AppText>
        )}

        {listing && shown.length > 0 && (
          <Group>
            {shown.map((d) => (
              <DocRow key={d.id} d={d} who={members.length > 1 && member === 'all' ? memberLabel(memberById(d.member_id)) : null} />
            ))}
          </Group>
        )}
      </View>
      {naming === 'rule' && open?.own ? (
        <RuleSheet folder={open.title} onClose={() => setNaming(null)} onSave={(what) => own.addRule(open.own!, what)} />
      ) : null}
      {naming === 'new' || naming === 'rename' ? (
        <FolderNameSheet
          start={naming === 'rename' ? open?.title : undefined}
          onClose={() => setNaming(null)}
          onSave={(name) => (naming === 'rename' && open?.own ? own.rename(open.own, name) : own.create(name))}
        />
      ) : null}
    </Screen>
  );
}

function DocRow({ d, who }: { d: DocumentSummary; who: string | null }) {
  const c = useColors();
  const days = daysUntil(d.expiry_date);
  const u = urgency(days);
  const detail = [who, categoryMeta[d.category]?.label, rupees(d.amount), formatDate(d.document_date)].filter(Boolean).join(' · ');
  return (
    <Row
      onPress={() => router.push(`/document/${d.id}`)}
      leading={<DocThumb doc={d} />}
      title={d.title}
      subtitle={detail}
      chevron={false}
      trailing={
        days != null && u !== 'later' ? (
          <Tag label={days < 0 ? 'Ended' : dueText(days)} tone={u === 'expired' ? 'danger' : 'warning'} />
        ) : d.pinned ? (
          <Star size={16} color={c.gold} fill={c.gold} />
        ) : null
      }
    />
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    minHeight: 52,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: -4, marginBottom: space.sm, alignSelf: 'flex-start', minHeight: 44 },
  rules: { gap: space.md, padding: space.lg, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, marginBottom: space.lg },
  rule: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md },
  addRule: { flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'flex-start', minHeight: 32 },
  allRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.lg,
    paddingHorizontal: space.lg,
    minHeight: 56,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  searchInput: { flex: 1, fontFamily: font.regular, fontSize: 16, paddingVertical: space.md, outlineStyle: 'none' } as object,
});
