import Constants from 'expo-constants';
import { AppState, Platform } from 'react-native';

import { API_URL } from './api';
import { accessToken } from './supabase';

// How long the app is open, for the owner's usage numbers: a tiny ping when
// it opens, once a minute while it stays open, and when it goes to the
// background. It carries no content, only the platform and app version.

const BEAT_MS = 60_000;
const version = Constants.expoConfig?.version ?? '';

async function ping(state: 'active' | 'background'): Promise<void> {
  try {
    const token = await accessToken();
    if (!token) return;
    await fetch(`${API_URL}/me/ping`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ state, platform: Platform.OS, version }),
      keepalive: true,
    });
  } catch {
    // offline or server asleep: the next beat tries again
  }
}

/** Start pinging for the signed-in person. Returns a stop function. */
export function startUsagePings(): () => void {
  const isWeb = Platform.OS === 'web' && typeof document !== 'undefined';
  const visible = () => (isWeb ? document.visibilityState === 'visible' : AppState.currentState === 'active');
  let timer: ReturnType<typeof setInterval> | null = null;

  const begin = () => {
    if (timer) return;
    ping('active');
    timer = setInterval(() => visible() && ping('active'), BEAT_MS);
  };
  const end = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
    ping('background');
  };
  const onChange = () => (visible() ? begin() : end());

  if (visible()) begin();
  const sub = AppState.addEventListener('change', onChange);
  if (isWeb) document.addEventListener('visibilitychange', onChange);
  return () => {
    sub.remove();
    if (isWeb) document.removeEventListener('visibilitychange', onChange);
    if (timer) clearInterval(timer);
    timer = null;
  };
}
