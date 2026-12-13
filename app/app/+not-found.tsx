import { Link, Stack } from 'expo-router';
import { View } from 'react-native';

import { AppText } from '@/components/ui';
import { space, useColors } from '@/theme';

export default function NotFoundScreen() {
  const c = useColors();
  return (
    <>
      <Stack.Screen options={{ title: 'Not found' }} />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, backgroundColor: c.bg }}>
        <AppText variant="title">This page doesn't exist.</AppText>
        <Link href="/" style={{ marginTop: space.lg }}>
          <AppText variant="bodyStrong" color={c.primary}>
            Go to Home
          </AppText>
        </Link>
      </View>
    </>
  );
}
