import { router } from 'expo-router';
import { FolderPlus } from '@/components/icons';
import { StyleSheet, View } from 'react-native';

import { AppText, Card } from '@/components/ui';
import type { Folder } from '@/lib/folders';
import { useT } from '@/lib/i18n';
import type { StringKey } from '@/lib/strings';
import { radius, space, useCategoryTint, useColors } from '@/theme';

type Counted = Folder & { count: number };

/** Two-column grid of the main categories, each with its count. */
export function CategoryGrid({ items, onPick, onNew }: { items: Counted[]; onPick?: (key: string) => void; onNew?: () => void }) {
  return (
    <View style={styles.grid}>
      {items.map((f) => (
        <CategoryTile
          key={f.key}
          f={f}
          onPress={() => (onPick ? onPick(f.key) : router.navigate({ pathname: '/documents', params: { folder: f.key } }))}
        />
      ))}
      {onNew ? <NewFolderTile onPress={onNew} /> : null}
    </View>
  );
}

/** Make your own folder. */
function NewFolderTile({ onPress }: { onPress: () => void }) {
  const c = useColors();
  const { t } = useT();
  return (
    <Card onPress={onPress} accessibilityLabel={t('folders.new')} style={[styles.tile, styles.newTile, { borderColor: c.border }]}>
      <View style={[styles.icon, { backgroundColor: c.primarySoft }]}>
        <FolderPlus size={20} color={c.primary} strokeWidth={2} />
      </View>
      <AppText variant="bodyStrong" color={c.primary} numberOfLines={1} style={{ marginTop: space.md }}>
        {t('folders.new')}
      </AppText>
      <AppText variant="caption" color={c.textMuted} numberOfLines={1}>
        {t('folders.newHint')}
      </AppText>
    </Card>
  );
}

function CategoryTile({ f, onPress }: { f: Counted; onPress: () => void }) {
  const c = useColors();
  const [bg, fg] = useCategoryTint(f.tint);
  const Icon = f.icon;
  const { t } = useT();
  const title = f.own ? f.title : t(`folder.${f.key}` as StringKey);
  const hint = f.own ? t('folders.empty') : t(`hint.${f.key}` as StringKey);
  return (
    <Card onPress={onPress} accessibilityLabel={`${title}, ${f.count}`} style={styles.tile}>
      <View style={[styles.icon, { backgroundColor: bg }]}>
        <Icon size={20} color={fg} strokeWidth={2} />
      </View>
      <AppText variant="bodyStrong" numberOfLines={1} style={{ marginTop: space.md }}>
        {title}
      </AppText>
      <AppText variant="caption" color={c.textMuted} numberOfLines={1}>
        {f.count === 0 ? hint : f.count === 1 ? t('cats.countOne') : t('cats.count', { n: f.count })}
      </AppText>
    </Card>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  tile: { flexBasis: '47%', flexGrow: 1, maxWidth: '48.4%', padding: space.lg },
  newTile: { borderStyle: 'dashed', borderWidth: 1.5, elevation: 0, boxShadow: 'none' } as object,
  icon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
});
