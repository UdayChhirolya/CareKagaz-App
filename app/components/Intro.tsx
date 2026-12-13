import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { AppText } from '@/components/ui';
import { font, space, useColors, useTheme } from '@/theme';

const mark = require('@/assets/images/logo-mark.png');

// Matches the native splash colours, so the hand-over is seamless.
const BG = { light: '#F8F4ED', dark: '#121413' };
const MIN_MS = 6500;
const EXIT_MS = 760;

// What CareKagaz does, one line at a time while it opens.
const LINES = ['Reads and files every document', 'Reminds you before things run out', 'Answers your questions in seconds'];
const LINE_START = 2500;
const LINE_EVERY = 1250;

const out = Easing.out(Easing.cubic);

/**
 * The opening moment, about 6.5 seconds: a gold ring opens, the wallet settles
 * in, the name rises, three lines say what the app does while a thin gold bar
 * fills, then everything lifts and fades into the app. Stays (with a calm note)
 * if the sleeping server is slow. Short and still for people who turn off motion.
 */
export function Intro({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const c = useColors();
  const dark = useTheme().scheme === 'dark';
  const still = useReducedMotion();
  const minMs = still ? 1200 : MIN_MS;
  const [minDone, setMinDone] = useState(false);
  const [slow, setSlow] = useState(false);

  const ring = useSharedValue(0);
  const logo = useSharedValue(0);
  const glow = useSharedValue(0);
  const care = useSharedValue(0);
  const kagaz = useSharedValue(0);
  const tag = useSharedValue(0);
  const rule = useSharedValue(0);
  const bar = useSharedValue(0);
  const line = useSharedValue(0); // 0..LINES.length, which line is showing
  const breathe = useSharedValue(0);
  const leave = useSharedValue(0);

  useEffect(() => {
    if (still) {
      for (const v of [ring, logo, care, kagaz, tag, rule]) v.value = 1;
      glow.value = 0.7;
    } else {
      ring.value = withTiming(1, { duration: 1100, easing: out });
      logo.value = withDelay(150, withSpring(1, { damping: 15, stiffness: 110, mass: 0.9 }));
      glow.value = withDelay(500, withRepeat(withSequence(withTiming(1, { duration: 1400 }), withTiming(0.5, { duration: 1400 })), -1, true));
      breathe.value = withDelay(1400, withRepeat(withTiming(1, { duration: 2400, easing: Easing.inOut(Easing.sin) }), -1, true));
      care.value = withDelay(850, withTiming(1, { duration: 650, easing: out }));
      kagaz.value = withDelay(1050, withTiming(1, { duration: 650, easing: out }));
      tag.value = withDelay(1500, withTiming(1, { duration: 700, easing: out }));
      rule.value = withDelay(1900, withTiming(1, { duration: 700, easing: out }));
      bar.value = withTiming(1, { duration: MIN_MS - 200, easing: Easing.inOut(Easing.quad) });
      line.value = withDelay(
        LINE_START,
        withSequence(
          ...LINES.map((_, i) => withDelay(i ? LINE_EVERY - 450 : 0, withTiming(i + 1, { duration: 450, easing: out }))),
        ),
      );
    }
    const t1 = setTimeout(() => setMinDone(true), minMs);
    const t2 = setTimeout(() => setSlow(true), minMs + 4000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!(ready && minDone)) return;
    leave.value = withTiming(1, { duration: still ? 250 : EXIT_MS, easing: Easing.inOut(Easing.cubic) });
    const t = setTimeout(onDone, (still ? 250 : EXIT_MS) + 40);
    return () => clearTimeout(t);
  }, [ready, minDone]); // eslint-disable-line react-hooks/exhaustive-deps

  // The whole screen fades last, after the content has lifted away.
  const screen = useAnimatedStyle(() => ({ opacity: interpolate(leave.value, [0, 0.45, 1], [1, 1, 0]) }));
  const content = useAnimatedStyle(() => ({
    opacity: interpolate(leave.value, [0, 0.6], [1, 0], 'clamp'),
    transform: [{ translateY: -leave.value * 26 }, { scale: 1 + leave.value * 0.06 }],
  }));
  const ringStyle = useAnimatedStyle(() => ({
    opacity: ring.value * 0.9,
    transform: [{ scale: 0.55 + ring.value * 0.45 + breathe.value * 0.02 }],
  }));
  const logoStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, logo.value * 1.4),
    transform: [{ scale: 0.72 + logo.value * 0.28 + breathe.value * 0.015 }, { translateY: (1 - logo.value) * 18 }],
  }));
  const glowStyle = useAnimatedStyle(() => ({ opacity: glow.value * 0.9, transform: [{ scale: 0.9 + glow.value * 0.12 }] }));
  const rise = (v: SharedValue<number>, by: number) =>
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useAnimatedStyle(() => ({ opacity: v.value, transform: [{ translateY: (1 - v.value) * by }] }));
  const careStyle = rise(care, 16);
  const kagazStyle = rise(kagaz, 16);
  const tagStyle = rise(tag, 10);
  const ruleStyle = useAnimatedStyle(() => ({ width: 64 * rule.value, opacity: rule.value }));
  const barStyle = useAnimatedStyle(() => ({ width: `${bar.value * 100}%` }));

  const gold = dark ? '#D9B45A' : '#B8892B';
  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.wrap, { backgroundColor: dark ? BG.dark : BG.light }, screen]} pointerEvents="none">
      <Animated.View style={[styles.stack, content]}>
        <View style={styles.center}>
          <Animated.View style={[styles.glow, { backgroundColor: dark ? 'rgba(217,180,90,0.14)' : 'rgba(212,175,55,0.16)' }, glowStyle]} />
          <Animated.View style={[styles.ring, { borderColor: dark ? 'rgba(217,180,90,0.45)' : 'rgba(184,137,43,0.38)' }, ringStyle]} />
          <Animated.View style={logoStyle}>
            <Image source={mark} style={styles.mark} accessibilityIgnoresInvertColors />
          </Animated.View>
        </View>

        <View style={styles.nameRow} accessible accessibilityRole="header" accessibilityLabel="CareKagaz">
          <Animated.View style={careStyle}>
            <AppText style={[styles.name, { color: c.text }]}>Care</AppText>
          </Animated.View>
          <Animated.View style={kagazStyle}>
            <AppText style={[styles.name, { color: gold }]}>Kagaz</AppText>
          </Animated.View>
        </View>
        <Animated.View style={[{ alignItems: 'center', marginTop: space.sm }, tagStyle]}>
          <AppText variant="section" color={c.textMuted} style={{ letterSpacing: 3 }}>
            Your family vault
          </AppText>
        </Animated.View>
        <Animated.View style={[styles.rule, { backgroundColor: gold }, ruleStyle]} />

        <View style={styles.lines}>
          {!still && LINES.map((text, i) => <Line key={text} text={text} index={i} line={line} color={c.textMuted} />)}
        </View>
      </Animated.View>

      <View style={styles.foot}>
        {slow && !ready ? (
          <AppText variant="caption" color={c.textFaint} style={styles.slow}>
            Waking up the server. The first open after a break can take up to a minute.
          </AppText>
        ) : null}
        <View style={[styles.track, { backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,84,70,0.08)' }]}>
          <Animated.View style={[styles.fill, { backgroundColor: gold }, barStyle]} />
        </View>
      </View>
    </Animated.View>
  );
}

/** One of the three lines: rises in when its turn comes, then gives way to the next. */
function Line({ text, index, line, color }: { text: string; index: number; line: SharedValue<number>; color: string }) {
  const last = index === LINES.length - 1;
  const style = useAnimatedStyle(() => {
    // in: line goes index -> index+1; out: index+1 -> index+2
    const inP = Math.min(1, Math.max(0, line.value - index));
    const outP = last ? 0 : Math.min(1, Math.max(0, line.value - index - 1));
    return {
      opacity: inP * (1 - outP),
      transform: [{ translateY: (1 - inP) * 12 - outP * 12 }],
    };
  });
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }, style]}>
      <AppText color={color} style={{ fontFamily: font.medium, fontSize: 15, textAlign: 'center' }}>
        {text}
      </AppText>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center', zIndex: 100 },
  stack: { alignItems: 'center' },
  center: { width: 240, height: 240, alignItems: 'center', justifyContent: 'center' },
  glow: { position: 'absolute', width: 210, height: 210, borderRadius: 105 },
  ring: { position: 'absolute', width: 236, height: 236, borderRadius: 118, borderWidth: 1.5 },
  mark: { width: 168, height: 168 },
  nameRow: { flexDirection: 'row', marginTop: space.xl },
  // lineHeight and padding leave room below the line for the "g" in Kagaz
  name: { fontFamily: font.bold, fontSize: 36, lineHeight: 48, paddingBottom: 4, letterSpacing: -0.8 },
  rule: { height: 2, borderRadius: 1, marginTop: space.xl },
  lines: { height: 28, alignSelf: 'stretch', minWidth: 300, marginTop: space.xl },
  foot: { position: 'absolute', bottom: 56, left: 32, right: 32, alignItems: 'center', gap: space.lg },
  slow: { textAlign: 'center' },
  track: { width: 132, height: 3, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 3, borderRadius: 2 },
});
