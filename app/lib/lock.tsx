// App lock: fingerprint, face or the phone's own PIN. Phone only. On by
// default when the phone has a screen lock; it can be turned off in Profile.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';

const KEY = 'carekagaz.appLock';
const RELOCK_AFTER_MS = 60_000; // back from the background after a minute → ask again

type Lock = {
  supported: boolean;
  enabled: boolean;
  locked: boolean;
  setEnabled: (on: boolean) => Promise<boolean>;
  unlock: () => Promise<boolean>;
};

const Ctx = createContext<Lock>({
  supported: false,
  enabled: false,
  locked: false,
  setEnabled: async () => false,
  unlock: async () => true,
});

async function check(prompt: string) {
  const r = await LocalAuthentication.authenticateAsync({ promptMessage: prompt, cancelLabel: 'Cancel' });
  return r.success;
}

export function LockProvider({ children }: { children: ReactNode }) {
  const [supported, setSupported] = useState(false);
  const [enabled, setOn] = useState(false);
  const [locked, setLocked] = useState(false);
  const leftAt = useRef<number | null>(null);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    (async () => {
      const has = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.getEnrolledLevelAsync()) > 0;
      setSupported(has);
      const saved = await AsyncStorage.getItem(KEY);
      const on = has && saved !== '0';
      if (has && saved == null) await AsyncStorage.setItem(KEY, '1');
      setOn(on);
      setLocked(on);
    })();
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') leftAt.current = Date.now();
      if (s === 'active' && leftAt.current && Date.now() - leftAt.current > RELOCK_AFTER_MS) setLocked(true);
    });
    return () => sub.remove();
  }, [enabled]);

  const unlock = useCallback(async () => {
    const ok = await check('Unlock CareKagaz');
    if (ok) setLocked(false);
    return ok;
  }, []);

  const setEnabled = useCallback(async (on: boolean) => {
    if (!(await check(on ? 'Turn on app lock' : 'Turn off app lock'))) return false;
    await AsyncStorage.setItem(KEY, on ? '1' : '0');
    setOn(on);
    return true;
  }, []);

  return <Ctx.Provider value={{ supported, enabled, locked, setEnabled, unlock }}>{children}</Ctx.Provider>;
}

export const useLock = () => useContext(Ctx);
