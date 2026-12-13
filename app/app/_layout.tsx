import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from "@expo-google-fonts/inter";
import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider as NavTheme,
  useRootNavigationState,
  useRouter,
  useSegments,
} from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Lock } from "@/components/icons";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import "react-native-reanimated";

import { LanguageProvider } from "@/lib/i18n";
import { LockProvider, useLock } from "@/lib/lock";
import { PinGate, usePinGate } from "@/components/PinGate";
import { updateWidget } from "@/lib/widget";
import { syncNotifications, useNotificationTaps } from "@/lib/notifications";
import { ShareInProvider, useShareIn } from "@/lib/shareIn";
import { AppDataProvider, useAppData } from "@/lib/store";
import { Intro } from "@/components/Intro";
import { AppText, Button } from "@/components/ui";
import {
  elevation,
  palette,
  space,
  ThemeProvider,
  useColors,
  useTheme,
} from "@/theme";

export { ErrorBoundary } from "expo-router";

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    if (error) throw error;
  }, [error]);

  if (!loaded) return null;
  return (
    <ShareInProvider>
      <LanguageProvider>
      <ThemeProvider>
        <AppDataProvider>
          <LockProvider>
            <RootNav />
          </LockProvider>
        </AppDataProvider>
      </ThemeProvider>
      </LanguageProvider>
    </ShareInProvider>
  );
}

function RootNav() {
  const dark = useTheme().scheme === "dark";
  const c = dark ? palette.dark : palette.light;
  const base = dark ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: {
      ...base.colors,
      primary: c.primary,
      background: c.bg,
      card: c.surface,
      text: c.text,
      border: c.border,
    },
  };

  const { session, members, membersState, documents, documentsState, vault } =
    useAppData();
  const pinGate = usePinGate(session?.user.id);
  const lock = useLock();
  const signedIn = !!session;
  // Only the first load holds the splash screen. A later reload (Retry, pull
  // to refresh) must not unmount the navigator, or the person lands on Home.
  const [settled, setSettled] = useState(false);
  const loadedOnce =
    signedIn && (membersState === "ready" || membersState === "error");
  if (!signedIn && settled) setSettled(false);
  else if (loadedOnce && !settled) setSettled(true);
  const checking =
    session === undefined || (signedIn && !settled && !loadedOnce);
  // Members failed to load: let the app open and show its own retry banner.
  const needsSetup =
    signedIn && membersState === "ready" && members.length === 0;

  // The animated intro takes over from the native splash straight away.
  const [introDone, setIntroDone] = useState(false);
  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);

  // Keep phone reminders in step with the papers (no-op on the website).
  useEffect(() => {
    // only your own documents set reminders on this phone
    if (signedIn && !vault && membersState === "ready" && documentsState === "ready") {
      syncNotifications(documents, members);
      updateWidget(documents, members);
    }
  }, [signedIn, vault, membersState, documentsState, documents, members]);
  useNotificationTaps();
  useShareIn(signedIn && !checking && !needsSetup && !lock.locked);

  // When sign-in or setup state changes, send the person to the right screen
  // ourselves. Left to Stack.Protected alone, it falls back to whichever public
  // screen is left (privacy/terms), which looked like the app had vanished.
  const router = useRouter();
  const segments = useSegments();
  const first = segments[0] as string | undefined;
  const navReady = !!useRootNavigationState()?.key;
  useEffect(() => {
    if (checking || !navReady) return;
    const isPublic = first === "privacy" || first === "terms" || first === "s";
    if (!signedIn) {
      if (first !== "login" && !isPublic) router.replace("/login");
    } else if (needsSetup) {
      if (first !== "welcome") router.replace("/welcome");
    } else if (first === "login" || first === "welcome") {
      router.replace("/");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checking, navReady, signedIn, needsSetup, first]);

  const intro = introDone ? null : (
    <Intro ready={!checking} onDone={() => setIntroDone(true)} />
  );
  if (checking && introDone) return <Opening />;

  // Same tree shape while loading and after, so the intro never restarts.
  return (
    <>
      {checking ? null : (
        <NavTheme value={theme}>
          <StatusBar style={dark ? "light" : "dark"} />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: c.bg },
            }}
          >
            <Stack.Protected guard={!signedIn}>
              <Stack.Screen name="login" />
            </Stack.Protected>
            <Stack.Protected guard={needsSetup}>
              <Stack.Screen name="welcome" />
            </Stack.Protected>
            <Stack.Protected guard={signedIn && !needsSetup}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="document/[id]/index" />
              <Stack.Screen
                name="document/[id]/edit"
                options={{ presentation: "modal" }}
              />
              <Stack.Screen
                name="document/[id]/reminder"
                options={{ presentation: "modal" }}
              />
              <Stack.Screen
                name="document/[id]/share"
                options={{ presentation: "modal" }}
              />
              <Stack.Screen name="timeline" />
              <Stack.Screen name="import" />
              <Stack.Screen name="emergency" />
              <Stack.Screen
                name="view/[id]"
                options={{
                  presentation: "fullScreenModal",
                  animation: "fade",
                  contentStyle: { backgroundColor: "#0B0F19" },
                }}
              />
              <Stack.Screen
                name="member/[id]"
                options={{ presentation: "modal" }}
              />
              <Stack.Screen name="ask" />
              <Stack.Screen name="note" />
              <Stack.Screen name="profile" />
              <Stack.Screen name="trash" />
              <Stack.Screen name="history" />
              <Stack.Screen name="checkup" />
              <Stack.Screen name="send" />
              <Stack.Screen name="access" />
              <Stack.Screen name="pin" />
              <Stack.Screen name="delete-account" />
            </Stack.Protected>
            <Stack.Screen name="s/[token]" />
            <Stack.Screen name="privacy" />
            <Stack.Screen name="terms" />
          </Stack>
          {signedIn && lock.locked ? (
            <LockScreen onUnlock={lock.unlock} />
          ) : null}
          {signedIn && pinGate.needed ? (
            <PinGate onUnlock={pinGate.unlock} />
          ) : null}
        </NavTheme>
      )}
      {intro}
    </>
  );
}

function LockScreen({ onUnlock }: { onUnlock: () => Promise<boolean> }) {
  const c = useColors();
  useEffect(() => {
    onUnlock();
  }, [onUnlock]);
  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: c.bg,
          alignItems: "center",
          justifyContent: "center",
          padding: space.xl,
        },
      ]}
    >
      <View
        style={[
          {
            width: 76,
            height: 76,
            borderRadius: 38,
            backgroundColor: c.surface,
            alignItems: "center",
            justifyContent: "center",
          },
          elevation(c, 2),
        ]}
      >
        <Lock size={30} color={c.primary} />
      </View>
      <AppText variant="title" style={{ marginTop: space.xl }}>
        CareKagaz is locked
      </AppText>
      <AppText
        color={c.textMuted}
        style={{ marginTop: space.sm, textAlign: "center" }}
      >
        Your documents are private. Unlock with your fingerprint, face or phone
        PIN.
      </AppText>
      <Button
        label="Unlock"
        onPress={onUnlock}
        style={{ marginTop: space.xxl, alignSelf: "stretch" }}
      />
    </View>
  );
}

/** Spinner that explains itself if the sleeping server takes a while to wake. */
function Opening() {
  const c = useColors();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(t);
  }, []);
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: c.bg,
        alignItems: "center",
        justifyContent: "center",
        padding: 32,
      }}
    >
      <ActivityIndicator color={c.primary} />
      {slow ? (
        <AppText
          color={c.textMuted}
          style={{ marginTop: 16, textAlign: "center" }}
        >
          Opening your vault… The first open after a break can take up to a
          minute.
        </AppText>
      ) : null}
    </View>
  );
}
