import { CalendarClock, FileCheck2, HeartPulse, type LucideIcon } from '@/components/icons';
import { Link } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { MAX_WIDTH } from '@/components/Screen';
import { AppText, Banner } from '@/components/ui';
import { signInWithGoogle, takeSignedOutElsewhere } from '@/lib/supabase';
import { font, radius, space, useColors } from '@/theme';

const points: { icon: LucideIcon; text: string }[] = [
  { icon: FileCheck2, text: 'Snap a bill, policy or report. We read and file it.' },
  { icon: CalendarClock, text: 'Know before insurance, PUC or warranty runs out.' },
  { icon: HeartPulse, text: "Keep your parents' reports and medicines in one place." },
];

export default function Login() {
  const c = useColors();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elsewhere, setElsewhere] = useState(false);
  useEffect(() => {
    takeSignedOutElsewhere().then(setElsewhere);
  }, []);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign in. Please try again.');
    } finally {
      if (Platform.OS !== 'web') setBusy(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={styles.wrap}>
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <View style={styles.brand}>
            <Image source={require('@/assets/images/logo-mark.png')} style={styles.mark} accessibilityIgnoresInvertColors />
            <AppText style={[styles.word, { color: c.text }]}>
              Care<AppText style={[styles.word, { color: c.gold }]}>Kagaz</AppText>
            </AppText>
          </View>
          <AppText variant="display" style={{ marginTop: space.xxl, fontSize: 34, lineHeight: 40 }}>
            Every family document,{'\n'}in one safe place.
          </AppText>
          <AppText color={c.textMuted} style={{ marginTop: space.md }}>
            {"CareKagaz keeps your household's documents and health records organised, and reminds you before anything is due."}
          </AppText>

          <View style={{ marginTop: space.xxxl, gap: space.lg }}>
            {points.map((p) => (
              <View key={p.text} style={styles.point}>
                <View style={[styles.pointIcon, { backgroundColor: c.primarySoft }]}>
                  <p.icon size={20} color={c.onPrimarySoft} strokeWidth={1.9} />
                </View>
                <AppText style={{ flex: 1 }}>{p.text}</AppText>
              </View>
            ))}
          </View>
        </View>

        <View style={{ gap: space.md, paddingBottom: space.lg }}>
          {elsewhere && !error ? (
            <Banner tone="warning" text="You were signed out here because your account was signed in on another device. CareKagaz stays signed in on one device at a time." />
          ) : null}
          {error ? <Banner text={error} /> : null}
          <Pressable
            onPress={busy ? undefined : go}
            accessibilityRole="button"
            accessibilityLabel="Continue with Google"
            style={({ pressed }) => [
              styles.google,
              { borderColor: c.border, backgroundColor: pressed ? c.inset : c.surface, opacity: busy ? 0.6 : 1 },
            ]}>
            <GoogleG />
            <AppText variant="bodyStrong" style={{ fontFamily: font.semibold }}>
              {busy ? 'Opening Google…' : 'Continue with Google'}
            </AppText>
          </Pressable>
          <AppText variant="caption" color={c.textMuted} style={{ textAlign: 'center' }}>
            We only use your name and email to sign you in. Your documents are visible only to you.{' '}
            <Link href="/privacy" style={{ color: c.primary }}>
              Privacy
            </Link>
            {' · '}
            <Link href="/terms" style={{ color: c.primary }}>
              Terms
            </Link>
          </AppText>
        </View>
      </View>
    </SafeAreaView>
  );
}

function GoogleG() {
  return (
    <Svg width={20} height={20} viewBox="0 0 48 48">
      <Path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <Path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
      <Path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.9-6.1z" />
      <Path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', paddingHorizontal: space.xl },
  brand: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  mark: { width: 52, height: 52 },
  word: { fontFamily: font.bold, fontSize: 22, letterSpacing: -0.5 },
  point: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  pointIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  google: {
    minHeight: 56,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
  },
});
