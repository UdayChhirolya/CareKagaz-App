// The four main screens sit side by side: swipe left or right to move between
// them, or tap the bar. The bar is a floating capsule of frosted glass over the
// page; a softer glass pill marks where you are and glides with your finger,
// stretching a little mid-way like a drop of liquid.
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { TopTabs as SwipeTabs, type MaterialTopTabBarProps } from 'expo-router/js-top-tabs';
import { Bell, House, LayoutGrid, Plus, type LucideIcon } from '@/components/icons';
import { useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TabBarSpace } from '@/components/Screen';
import { AppText, tap } from '@/components/ui';
import { comingUp } from '@/lib/documents';
import { useT } from '@/lib/i18n';
import { useAppData } from '@/lib/store';
import { font, useColors, useTheme } from '@/theme';

const ICONS: Record<string, LucideIcon> = { index: House, documents: LayoutGrid, scan: Plus, reminders: Bell };
const BAR_HEIGHT = 64;
const INSET = 5; // gap between the capsule's edge and the pill
const GAP = 10; // space between the capsule and the bottom of the screen
// Android can't blur what is behind a view without wrapping every screen, so
// the glass there is a little more solid; iOS and the web get real blur.
const REAL_BLUR = Platform.OS !== 'android';

function useBottom() {
  const insets = useSafeAreaInsets();
  return Math.max(insets.bottom, Platform.OS === 'android' ? 8 : 6) + GAP;
}

function GlassTabBar({ state, descriptors, emitter, jumpTo, position }: MaterialTopTabBarProps) {
  const c = useColors();
  const dark = useTheme().scheme === 'dark';
  const bottom = useBottom();
  const { documents } = useAppData();
  const dueSoon = comingUp(documents).filter((d) => d.days >= 0 && d.days <= 30).length;
  const [width, setWidth] = useState(0);

  const count = state.routes.length;
  const slot = width > 0 ? (width - INSET * 2) / count : 0;
  const steps = state.routes.map((_, i) => i);
  const many = steps.length > 1;
  const translateX = many ? position.interpolate({ inputRange: steps, outputRange: steps.map((i) => i * slot) }) : 0;
  // Between two tabs the pill widens a touch, then settles: reads as liquid, not a sliding box.
  const half = steps.flatMap((i) => (i < steps.length - 1 ? [i, i + 0.5] : [i]));
  const scaleX = many
    ? position.interpolate({ inputRange: half, outputRange: half.map((v) => (v % 1 ? 1.12 : 1)), extrapolate: 'clamp' })
    : 1;

  const glass = dark
    ? { fill: REAL_BLUR ? 'rgba(30,33,32,0.62)' : 'rgba(30,33,32,0.96)', edge: 'rgba(255,255,255,0.10)', sheen: 'rgba(255,255,255,0.07)' }
    : { fill: REAL_BLUR ? 'rgba(255,255,255,0.68)' : 'rgba(255,255,255,0.97)', edge: 'rgba(255,255,255,0.9)', sheen: 'rgba(255,255,255,0.75)' };
  const pill = dark
    ? { fill: 'rgba(217,180,90,0.16)', edge: 'rgba(233,205,135,0.22)' }
    : { fill: 'rgba(15,84,70,0.085)', edge: 'rgba(15,84,70,0.07)' };
  const inactive = dark ? c.textMuted : '#4B5563';
  const shadow = {
    boxShadow: dark ? '0px 10px 30px rgba(0,0,0,0.45)' : '0px 10px 30px rgba(15,23,42,0.12), 0px 1px 3px rgba(15,23,42,0.06)',
  } as ViewStyle;

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom }]}>
      <View
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={[styles.bar, { borderColor: dark ? glass.edge : 'rgba(15,23,42,0.06)' }, shadow]}>
        {/* the glass: blur, a soft fill, and a bright upper edge where light catches it */}
        <View style={[StyleSheet.absoluteFill, styles.clip]} pointerEvents="none">
          {REAL_BLUR ? <BlurView intensity={dark ? 45 : 55} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} /> : null}
          <View style={[StyleSheet.absoluteFill, { backgroundColor: glass.fill }]} />
          <LinearGradient colors={[glass.sheen, 'rgba(255,255,255,0)']} end={{ x: 0, y: 0.55 }} style={StyleSheet.absoluteFill} />
          <View style={[styles.rim, { borderColor: glass.edge }]} />
        </View>

        {slot > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[styles.pill, { width: slot, backgroundColor: pill.fill, borderColor: pill.edge, transform: [{ translateX }, { scaleX }] }]}
          />
        ) : null}

        {state.routes.map((route, i) => {
          const focused = state.index === i;
          const { options } = descriptors[route.key];
          const label = typeof options.title === 'string' ? options.title : route.name;
          const Icon = ICONS[route.name] ?? House;
          const add = route.name === 'scan';
          const color = focused ? c.primary : inactive;
          const badge = route.name === 'reminders' && dueSoon ? (dueSoon > 9 ? '9+' : String(dueSoon)) : null;

          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={options.tabBarAccessibilityLabel ?? (badge ? `${label}, ${dueSoon} ending in 30 days` : label)}
              onPress={() => {
                const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!focused && !event.defaultPrevented) {
                  tap();
                  jumpTo(route.key);
                }
              }}
              onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
              style={({ pressed }) => [styles.item, pressed && { transform: [{ scale: 0.92 }] }]}>
              <View style={styles.icon}>
                {add ? (
                  <View style={[styles.add, { backgroundColor: c.accent }]}>
                    <Plus size={17} color={c.onAccent} strokeWidth={2.6} />
                  </View>
                ) : (
                  <Icon size={22} color={color} strokeWidth={focused ? 2.3 : 1.9} />
                )}
                {badge ? (
                  <View style={[styles.badge, { backgroundColor: c.danger }]}>
                    <AppText style={styles.badgeText}>{badge}</AppText>
                  </View>
                ) : null}
              </View>
              <AppText numberOfLines={1} style={[styles.label, { color, fontFamily: focused ? font.semibold : font.medium }]}>
                {label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabLayout() {
  const c = useColors();
  const { t } = useT();
  const bottom = useBottom();
  return (
    <TabBarSpace.Provider value={BAR_HEIGHT + bottom}>
      <SwipeTabs
        tabBarPosition="bottom"
        tabBar={(props) => <GlassTabBar {...props} />}
        screenListeners={{ swipeEnd: tap }}
        style={{ backgroundColor: c.bg }}
        screenOptions={{
          swipeEnabled: true,
          animationEnabled: true,
          // all four are ready from the start, so a swipe never lands on an empty page
          lazy: false,
          sceneStyle: { backgroundColor: c.bg },
        }}>
        <SwipeTabs.Screen name="index" options={{ title: t('tab.home') }} />
        <SwipeTabs.Screen name="documents" options={{ title: t('tab.categories'), tabBarAccessibilityLabel: 'Document categories' }} />
        <SwipeTabs.Screen name="scan" options={{ title: t('tab.add'), tabBarAccessibilityLabel: 'Add a document' }} />
        <SwipeTabs.Screen name="reminders" options={{ title: t('tab.reminders') }} />
      </SwipeTabs>
    </TabBarSpace.Provider>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  bar: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 480,
    height: BAR_HEIGHT,
    padding: INSET,
    borderRadius: BAR_HEIGHT / 2,
    borderWidth: StyleSheet.hairlineWidth,
  },
  clip: { borderRadius: BAR_HEIGHT / 2, overflow: 'hidden' },
  rim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: BAR_HEIGHT / 2, borderWidth: 1 },
  pill: { position: 'absolute', top: INSET, bottom: INSET, left: INSET, borderRadius: (BAR_HEIGHT - INSET * 2) / 2, borderWidth: 1 },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3 },
  icon: { height: 26, minWidth: 26, alignItems: 'center', justifyContent: 'center' },
  add: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 11, lineHeight: 14, letterSpacing: 0.1 },
  badge: {
    position: 'absolute',
    top: -3,
    right: -9,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 10, lineHeight: 12, fontFamily: font.bold, color: '#FFFFFF' },
});
