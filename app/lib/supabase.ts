import 'react-native-url-polyfill/auto';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { AppState, Platform } from 'react-native';

import { sessionStore } from './sessionStore';

// The publishable key is meant to ship inside apps; it only allows sign-in.
// All data access goes through our backend, which checks the user's token.
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? 'https://qzwhsadlapulghnmcpey.supabase.co';
const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY || 'missing-publishable-key';

const isWeb = Platform.OS === 'web';
const canUseStorage = !isWeb || typeof window !== 'undefined';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    // Phone: the secure keychain. Website: the browser's storage.
    storage: canUseStorage ? sessionStore : undefined,
    persistSession: canUseStorage,
    autoRefreshToken: true,
    detectSessionInUrl: isWeb,
    flowType: 'pkce',
  },
});

// On phones, only refresh tokens while the app is open.
if (!isWeb) {
  AppState.addEventListener('change', (s) => {
    if (s === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}

WebBrowser.maybeCompleteAuthSession();

export async function signInWithGoogle(): Promise<void> {
  if (isWeb) {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    });
    if (error) throw error;
    return; // the browser leaves for Google and comes back signed in
  }

  const redirectTo = Linking.createURL('auth');
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, skipBrowserRedirect: true },
  });
  if (error || !data.url) throw error ?? new Error('Could not start Google sign-in.');

  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') return; // user closed the sheet
  const code = new URL(result.url).searchParams.get('code');
  if (!code) throw new Error('Google sign-in was cancelled.');
  const { error: exErr } = await supabase.auth.exchangeCodeForSession(code);
  if (exErr) throw exErr;
  freshSignIn = true;
}

// ---------- one sign-in at a time ----------
// An account stays signed in on one device only. Right after a new sign-in we
// end every other session; the other device notices within a minute (or the
// moment it reaches the server) and signs out with a short note.

// On the website, Google sends people back with ?code=... in the address.
let freshSignIn = isWeb && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('code');
const ENDED = 'carekagaz.signedOutElsewhere';

/** Call once a session exists: if it was just created, sign out everywhere else. */
export async function endOtherSessions(): Promise<void> {
  if (!freshSignIn) return;
  freshSignIn = false;
  await supabase.auth.signOut({ scope: 'others' }).catch(() => {});
}

let userSigningOut = false;
/** The person tapped Sign out themselves (so no "signed in elsewhere" note). */
export function markUserSignOut(on: boolean) {
  userSigningOut = on;
}
/** The session went away without anyone tapping Sign out: it was ended elsewhere. */
export function noteUnexpectedSignOut() {
  if (!userSigningOut) AsyncStorage.setItem(ENDED, '1').catch(() => {});
}

let endingHere = false;
/** This device's session was ended elsewhere: sign out here only, and say why on the sign-in screen. */
export async function endedHere(): Promise<void> {
  if (endingHere) return;
  endingHere = true;
  try {
    await AsyncStorage.setItem(ENDED, '1').catch(() => {});
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  } finally {
    endingHere = false;
  }
}

/** True once, if the last sign-out happened because the account signed in elsewhere. */
export async function takeSignedOutElsewhere(): Promise<boolean> {
  try {
    const v = await AsyncStorage.getItem(ENDED);
    if (v) await AsyncStorage.removeItem(ENDED);
    return !!v;
  } catch {
    return false;
  }
}

/** Ask Supabase if this session is still alive. Ends it here if it was ended elsewhere; ignores no-internet. */
export async function checkStillSignedIn(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) return;
  const { error } = await supabase.auth.getUser();
  if (!error) return;
  const status = (error as { status?: number }).status ?? 0;
  const code = (error as { code?: string }).code ?? '';
  if (status === 401 || status === 403 || code === 'session_not_found' || code === 'refresh_token_not_found') await endedHere();
}

export async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
