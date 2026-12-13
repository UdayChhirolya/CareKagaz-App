import { Link } from 'expo-router';
import { View } from 'react-native';

import { Header, Screen } from '@/components/Screen';
import { AppText } from '@/components/ui';
import { space, useColors } from '@/theme';

export const CONTACT_EMAIL = 'chhirolyau@gmail.com';
const UPDATED = '9 November 2026';

export function LegalPage({ title, sections }: { title: string; sections: { heading: string; body: string[] }[] }) {
  const c = useColors();
  return (
    <Screen>
      <Header title={title} subtitle={`CareKagaz · Last updated ${UPDATED}`} />
      {sections.map((s) => (
        <View key={s.heading} style={{ marginBottom: space.xxl }}>
          <AppText variant="heading" style={{ marginBottom: space.sm }}>
            {s.heading}
          </AppText>
          {s.body.map((p) => (
            <AppText key={p} color={c.textMuted} style={{ marginBottom: space.sm }}>
              {p}
            </AppText>
          ))}
        </View>
      ))}
      <View style={{ flexDirection: 'row', gap: space.xl, marginTop: space.lg }}>
        <Link href="/">
          <AppText variant="label" color={c.primary}>
            Open CareKagaz
          </AppText>
        </Link>
        <Link href="/privacy">
          <AppText variant="label" color={c.primary}>
            Privacy
          </AppText>
        </Link>
        <Link href="/terms">
          <AppText variant="label" color={c.primary}>
            Terms
          </AppText>
        </Link>
      </View>
    </Screen>
  );
}
