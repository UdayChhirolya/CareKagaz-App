import { router } from 'expo-router';
import { Search, Send, Star, X } from '@/components/icons';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { DocThumb } from '@/components/paper';
import { EmptyState, Header, Screen } from '@/components/Screen';
import { AppText, Group, Row, SectionTitle, tap } from '@/components/ui';
import { memberLabel } from '@/lib/documents';
import { useT } from '@/lib/i18n';
import { useAppData } from '@/lib/store';
import { elevation, radius, space, useColors } from '@/theme';

/** Share: pick any document, then send the file or a link that expires. */
export default function SendDocument() {
  const c = useColors();
  const { t } = useT();
  const { documents, memberById } = useAppData();
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => {
    const live = documents.filter((d) => d.mime_type !== 'text/plain');
    if (!q) return live;
    return live.filter((d) =>
      [d.title, d.issuer, memberLabel(memberById(d.member_id))].some((v) => v?.toLowerCase().includes(q)),
    );
  }, [documents, memberById, q]);
  const pinned = q ? [] : shown.filter((d) => d.pinned);
  const rest = q ? shown : shown.filter((d) => !d.pinned);

  const open = (id: string) => {
    tap();
    router.push({ pathname: '/document/[id]/share', params: { id } });
  };
  const row = (d: (typeof documents)[number]) => (
    <Row
      key={d.id}
      onPress={() => open(d.id)}
      leading={<DocThumb doc={d} />}
      title={d.title}
      subtitle={[memberLabel(memberById(d.member_id)), d.issuer].filter(Boolean).join(' · ')}
      trailing={<Send size={17} color={c.primary} />}
      chevron={false}
    />
  );

  return (
    <Screen>
      <Header back title={t('send.title')} subtitle={t('send.sub')} />

      <View style={[styles.search, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 1)]}>
        <Search size={20} color={c.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('cats.search')}
          placeholderTextColor={c.textFaint}
          selectionColor={c.primary}
          style={[styles.input, { color: c.text }]}
          returnKeyType="search"
          autoFocus={false}
          accessibilityLabel={t('cats.search')}
        />
        {query ? (
          <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Clear search">
            <X size={18} color={c.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {shown.length === 0 ? (
        <View style={{ marginTop: space.xxl }}>
          <EmptyState
            icon={Send}
            title={q ? t('cats.noMatch', { q: query.trim() }) : t('send.empty')}
            body={q ? t('send.tryOther') : t('send.emptySub')}
          />
        </View>
      ) : (
        <>
          {pinned.length ? (
            <>
              <SectionTitle title={t('home.pinned')} style={{ marginTop: space.xxl }} />
              <Group>{pinned.map(row)}</Group>
            </>
          ) : null}
          <SectionTitle title={q ? t('send.results') : t('send.all')} style={{ marginTop: space.xxl }} />
          <Group>{rest.map(row)}</Group>
          <View style={styles.hint}>
            <Star size={14} color={c.gold} />
            <AppText variant="caption" color={c.textMuted} style={{ flex: 1 }}>
              {t('send.hint')}
            </AppText>
          </View>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 52,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, fontSize: 16, paddingVertical: space.md },
  hint: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.lg, paddingHorizontal: space.xs },
});
