import { router } from 'expo-router';
import { ArrowLeft, type LucideIcon } from '@/components/icons';
import { createContext, useContext, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, IconButton } from '@/components/ui';
import { radius, space, useColors } from '@/theme';

// Keeps content in a readable column on tablets and desktop web.
export const MAX_WIDTH = 600;

/** Height of the floating tab bar (plus the phone's own bottom bar) that screens must leave clear. */
export const TabBarSpace = createContext(0);

export function Screen({
  children,
  onRefresh,
  refreshing = false,
  footer,
  inTabs = false,
}: {
  children: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  footer?: ReactNode;
  /** Inside the tab bar, which already clears the phone's navigation bar. */
  inTabs?: boolean;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const barSpace = useContext(TabBarSpace);
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView
        contentContainerStyle={[styles.scroll, barSpace ? { paddingBottom: barSpace + space.xxxl } : null]}
        scrollIndicatorInsets={barSpace ? { bottom: barSpace } : undefined}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.primary} colors={[c.primary]} /> : undefined
        }>
        <View style={styles.column}>{children}</View>
      </ScrollView>
      {footer ? (
        <View style={[styles.footer, { backgroundColor: c.bg, borderTopColor: c.border, paddingBottom: inTabs ? space.md + barSpace : Math.max(insets.bottom, space.lg) }]}>
          <View style={styles.column}>{footer}</View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

export function Header({
  title,
  subtitle,
  right,
  back,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  back?: boolean;
}) {
  const c = useColors();
  return (
    <View style={{ marginBottom: space.xxl }}>
      {back ? (
        <View style={{ marginLeft: -space.md, marginBottom: space.sm }}>
          <IconButton
            icon={ArrowLeft}
            label="Back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          />
        </View>
      ) : null}
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <AppText variant="display" accessibilityRole="header">
            {title}
          </AppText>
          {subtitle ? (
            <AppText color={c.textMuted} style={{ marginTop: space.xs }}>
              {subtitle}
            </AppText>
          ) : null}
        </View>
        {right}
      </View>
    </View>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  onAction,
  actionIcon,
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  action?: string;
  onAction?: () => void;
  actionIcon?: LucideIcon;
}) {
  const c = useColors();
  return (
    <View style={[styles.empty, { backgroundColor: c.inset }]}>
      <Icon size={28} color={c.textMuted} strokeWidth={1.7} />
      <AppText variant="heading" style={{ marginTop: space.md, textAlign: 'center' }}>
        {title}
      </AppText>
      <AppText color={c.textMuted} style={{ marginTop: space.xs, textAlign: 'center', maxWidth: 340 }}>
        {body}
      </AppText>
      {action ? <Button label={action} icon={actionIcon} onPress={onAction} style={{ marginTop: space.xl, alignSelf: 'stretch' }} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: space.huge * 2 },
  column: { width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  empty: { alignItems: 'center', paddingVertical: space.xxxl, paddingHorizontal: space.xl, borderRadius: radius.lg },
  footer: { paddingHorizontal: space.xl, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth },
});
