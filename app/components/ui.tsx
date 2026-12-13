import * as Haptics from 'expo-haptics';
import type { LucideIcon } from 'lucide-react-native';
import { ChevronRight } from '@/components/icons';
import { Children, isValidElement, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { LinearGradient } from 'expo-linear-gradient';

import { avatarTints, elevation, font, minTouch, radius, space, toneColors, type, useColors, type Tone } from '@/theme';

type Variant = keyof typeof type;

export const tap = () => {
  if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => {});
};
/** A firmer touch for something finished: saved, restored, imported. */
export const done = () => {
  if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
};
/** For deleting or something that needs care. */
export const warn = () => {
  if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
};
/** A light bump, e.g. when a pull-to-refresh lets go. */
export const bump = () => {
  if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
};

export function AppText({
  variant = 'body',
  color,
  tabular,
  style,
  ...rest
}: TextProps & { variant?: Variant; color?: string; tabular?: boolean; style?: StyleProp<TextStyle> }) {
  const c = useColors();
  return (
    <Text
      {...rest}
      style={[type[variant], { color: color ?? c.text }, tabular && { fontVariant: ['tabular-nums'] }, style]}
    />
  );
}

/* ───────── Buttons ───────── */

type ButtonKind = 'primary' | 'tonal' | 'outline' | 'ghost' | 'danger';

export function Button({
  label,
  icon: Icon,
  onPress,
  kind = 'primary',
  loading,
  disabled,
  style,
  accessibilityLabel,
}: {
  label: string;
  icon?: LucideIcon;
  onPress?: () => void;
  kind?: ButtonKind;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const c = useColors();
  const fg = {
    primary: c.onPrimary,
    tonal: c.onPrimarySoft,
    outline: c.text,
    ghost: c.primary,
    danger: c.danger,
  }[kind];
  const bg = (pressed: boolean) =>
    ({
      primary: pressed ? c.primaryPressed : c.primary,
      tonal: pressed ? c.insetPressed : c.primarySoft,
      outline: pressed ? c.inset : c.surface,
      ghost: pressed ? c.inset : 'transparent',
      danger: pressed ? c.dangerSoft : 'transparent',
    })[kind];
  const off = disabled || loading;
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg(pressed) },
        kind === 'outline' && { borderWidth: 1, borderColor: c.border },
        kind === 'primary' && !off && elevation(c, 1),
        off && { opacity: 0.55 },
        style,
      ]}>
      {loading ? <ActivityIndicator color={fg} /> : Icon ? <Icon size={20} color={fg} strokeWidth={2} /> : null}
      <AppText variant="bodyStrong" color={fg} style={{ fontFamily: font.semibold }}>
        {label}
      </AppText>
    </Pressable>
  );
}

export function IconButton({
  icon: Icon,
  onPress,
  label,
  color,
}: {
  icon: LucideIcon;
  onPress: () => void;
  label: string;
  color?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={({ pressed }) => [styles.iconButton, { backgroundColor: pressed ? c.inset : 'transparent' }]}>
      <Icon size={22} color={color ?? c.text} strokeWidth={1.9} />
    </Pressable>
  );
}

/* ───────── Grouped lists ───────── */

/** A rounded inset group; puts hairlines between its children. */
export function Group({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  const items = Children.toArray(children).filter(isValidElement);
  return (
    <View style={[styles.group, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 1), style]}>
      {items.map((child, i) => (
        <View key={child.key ?? i}>
          {i > 0 && <View style={[styles.hairline, { backgroundColor: c.border }]} />}
          {child}
        </View>
      ))}
    </View>
  );
}

export function Row({
  leading,
  title,
  subtitle,
  trailing,
  onPress,
  chevron = !!onPress,
  titleColor,
  accessibilityLabel,
  numberOfLines = 1,
}: {
  leading?: ReactNode;
  title: string;
  subtitle?: string | null;
  trailing?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  titleColor?: string;
  accessibilityLabel?: string;
  numberOfLines?: number;
}) {
  const c = useColors();
  const body = (pressed: boolean) => (
    <View style={[styles.row, pressed && { backgroundColor: c.inset }]}>
      {leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText variant="bodyStrong" numberOfLines={numberOfLines} color={titleColor}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" color={c.textMuted} numberOfLines={1} style={{ marginTop: 1 }}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {trailing}
      {chevron ? <ChevronRight size={18} color={c.textFaint} /> : null}
    </View>
  );
  if (!onPress) return body(false);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? [title, subtitle].filter(Boolean).join(', ')}>
      {({ pressed }) => body(pressed)}
    </Pressable>
  );
}

/** Label / value line for document fields. */
export function FieldRow({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  const c = useColors();
  return (
    <View style={styles.field}>
      <AppText color={c.textMuted} style={{ width: 104 }}>
        {label}
      </AppText>
      <AppText variant="bodyStrong" tabular color={valueColor} style={{ flex: 1, textAlign: 'right' }}>
        {value}
      </AppText>
    </View>
  );
}

export function SectionTitle({
  title,
  action,
  onAction,
  style,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  return (
    <View style={[styles.sectionTitle, style]}>
      <AppText variant="heading">{title}</AppText>
      {action ? (
        <Pressable onPress={onAction} hitSlop={12} accessibilityRole="button">
          {({ pressed }) => (
            <AppText variant="label" color={c.primary} style={{ opacity: pressed ? 0.6 : 1 }}>
              {action}
            </AppText>
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

/** A white card on a soft shadow. Pass onPress to make it a button. */
export function Card({
  children,
  onPress,
  style,
  level = 1,
  accessibilityLabel,
}: {
  children: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  level?: 1 | 2 | 3;
  accessibilityLabel?: string;
}) {
  const c = useColors();
  const base = [styles.card, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, level)];
  if (!onPress) return <View style={[...base, style]}>{children}</View>;
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [...base, pressed && { transform: [{ scale: 0.985 }], opacity: 0.96 }, style]}>
      {children}
    </Pressable>
  );
}

/** The deep-teal vault card used for the most important thing on a screen. */
export function Hero({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const c = useColors();
  // Margins belong on the outer box that carries the shadow; otherwise the
  // shadow is drawn over the margin as a pale band.
  const flat = { ...(StyleSheet.flatten(style) ?? {}) } as ViewStyle;
  const outer: ViewStyle = {};
  for (const k of ['margin', 'marginTop', 'marginBottom', 'marginHorizontal', 'marginVertical', 'marginLeft', 'marginRight'] as const) {
    if (flat[k] !== undefined) {
      (outer as Record<string, unknown>)[k] = flat[k];
      delete flat[k];
    }
  }
  const body = (
    <LinearGradient
      colors={[c.heroFrom, c.heroTo]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.hero, flat]}>
      <View pointerEvents="none" style={[styles.heroRing, { borderColor: c.heroLine }]} />
      <View pointerEvents="none" style={[styles.heroRing2, { borderColor: c.heroLine }]} />
      {children}
    </LinearGradient>
  );
  const shadow = [outer, { borderRadius: radius.xl }, elevation(c, 2)];
  if (!onPress) return <View style={shadow}>{body}</View>;
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      accessibilityRole="button"
      style={({ pressed }) => [...shadow, pressed && { transform: [{ scale: 0.985 }] }]}>
      {body}
    </Pressable>
  );
}

/* ───────── Small pieces ───────── */

export function IconTile({ icon: Icon, tone = 'neutral', size = 44 }: { icon: LucideIcon; tone?: Tone; size?: number }) {
  const c = useColors();
  const t = toneColors(c, tone);
  const bg = tone === 'neutral' ? c.inset : t.bg;
  return (
    <View style={{ width: size, height: size, borderRadius: radius.md, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon size={size * 0.46} color={tone === 'neutral' ? c.textMuted : t.fg} strokeWidth={1.9} />
    </View>
  );
}

export function Tag({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const c = useColors();
  const t = toneColors(c, tone);
  return (
    <View style={[styles.tag, { backgroundColor: t.bg }]}>
      <AppText variant="caption" color={t.fg} style={{ fontFamily: font.medium }}>
        {label}
      </AppText>
    </View>
  );
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function Avatar({ name, seed, size = 40, uri, ring }: { name: string; seed?: string; size?: number; uri?: string | null; ring?: string }) {
  // Remember which photo failed to load, so a new one gets a fresh try.
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const failed = !!uri && failedUri === uri;
  const box = {
    width: size,
    height: size,
    borderRadius: size / 2,
    ...(ring ? { borderWidth: Math.max(2, size / 28), borderColor: ring } : null),
  };
  if (uri && !failed) {
    return (
      <View style={[box, { overflow: 'hidden' }]}>
        <Image source={{ uri }} style={{ width: '100%', height: '100%' }} onError={() => setFailedUri(uri)} accessibilityIgnoresInvertColors />
      </View>
    );
  }
  return (
    <View
      style={[
        box,
        {
          backgroundColor: avatarTints[hash(seed ?? name) % avatarTints.length],
          alignItems: 'center',
          justifyContent: 'center',
        },
      ]}>
      <Text style={{ color: '#FFFFFF', fontFamily: font.semibold, fontSize: size * 0.38 }}>{initials(name)}</Text>
    </View>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  leading,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  leading?: ReactNode;
}) {
  const c = useColors();
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      accessibilityRole="radio"
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? c.primary : pressed ? c.inset : c.surface,
          borderColor: selected ? c.primary : c.border,
          paddingLeft: leading ? 6 : space.lg,
        },
      ]}>
      {leading}
      <AppText variant="label" color={selected ? c.onPrimary : c.text}>
        {label}
      </AppText>
    </Pressable>
  );
}

export function TextField({ label, hint, style, ...rest }: TextInputProps & { label: string; hint?: string }) {
  const c = useColors();
  return (
    <View style={style as StyleProp<ViewStyle>}>
      <AppText variant="label" color={c.textMuted} style={{ marginBottom: space.sm }}>
        {label}
      </AppText>
      <TextInput
        placeholderTextColor={c.textFaint}
        selectionColor={c.primary}
        {...rest}
        style={[styles.input, { backgroundColor: c.surface, color: c.text, borderColor: c.border }]}
      />
      {hint ? (
        <AppText variant="caption" color={c.textMuted} style={{ marginTop: space.xs }}>
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

export function Banner({ text, tone = 'danger', action, onAction }: { text: string; tone?: Tone; action?: string; onAction?: () => void }) {
  const c = useColors();
  const t = toneColors(c, tone);
  return (
    <View style={[styles.banner, { backgroundColor: t.bg }]}>
      <AppText variant="label" color={t.fg} style={{ flex: 1 }}>
        {text}
      </AppText>
      {action ? (
        <Pressable onPress={onAction} hitSlop={10} accessibilityRole="button">
          <AppText variant="label" color={t.fg} style={{ fontFamily: font.semibold, textDecorationLine: 'underline' }}>
            {action}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 52,
    borderRadius: radius.md,
    paddingHorizontal: space.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  iconButton: {
    width: minTouch,
    height: minTouch,
    borderRadius: minTouch / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  group: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  hairline: { height: StyleSheet.hairlineWidth, marginLeft: space.lg },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    minHeight: 64,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: 14,
  },
  sectionTitle: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: space.md,
  },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.lg },
  hero: { borderRadius: radius.xl, padding: space.xl, overflow: 'hidden' },
  heroRing: { position: 'absolute', width: 260, height: 260, borderRadius: 130, borderWidth: 1, right: -90, top: -120 },
  heroRing2: { position: 'absolute', width: 180, height: 180, borderRadius: 90, borderWidth: 1, right: -40, top: -70 },
  tag: { paddingHorizontal: space.sm, paddingVertical: 3, borderRadius: radius.sm, alignSelf: 'flex-start' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingRight: space.lg,
    height: 40,
    borderWidth: 1,
    borderRadius: radius.pill,
  },
  input: {
    minHeight: 52,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    fontFamily: font.regular,
    fontSize: 16,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.md,
  },
});
