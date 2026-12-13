// On the website the vault opens only after the security PIN, like DigiLocker.
// First visit: create a 6-digit PIN. Later: enter it. Asked again after 15
// minutes away. "Forgot PIN?" signs out; after signing in with Google again
// the person sets a new PIN.
import { KeyRound, ShieldCheck } from '@/components/icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { checkPin, getPinState, onPinNeeded, setPin, type PinState } from '@/lib/api';
import { useAppData } from '@/lib/store';
import { elevation, font, space, useColors } from '@/theme';
import { PinInput } from './PinInput';
import { AppText, Banner, Button } from './ui';

const IDLE_MS = 15 * 60_000;
const OK_KEY = 'carekagaz.pinOk'; // this tab's unlock, for reloads
const RESET_KEY = 'carekagaz.pinReset'; // "Forgot PIN?" pressed: set a new one after sign-in

const web = Platform.OS === 'web' && typeof window !== 'undefined';
const read = (s: Storage | undefined, k: string) => {
  try {
    return s?.getItem(k) ?? null;
  } catch {
    return null;
  }
};
const write = (s: Storage | undefined, k: string, v: string | null) => {
  try {
    if (v === null) s?.removeItem(k);
    else s?.setItem(k, v);
  } catch {
    // private mode: fine, the PIN is just asked again
  }
};
const session = web ? window.sessionStorage : undefined;
const local = web ? window.localStorage : undefined;

/** True while the website must still ask for the PIN. Always false in the phone app. */
export function usePinGate(userId: string | undefined) {
  // Whose PIN this tab already took (kept across a reload for 15 minutes).
  const [okFor, setOkFor] = useState<string | null>(() => {
    const [u, at] = (read(session, OK_KEY) ?? '').split(':');
    return u && Date.now() - Number(at) < IDLE_MS ? u : null;
  });
  const open = !!userId && okFor === userId;
  const last = useRef(0);
  const { refresh } = useAppData();

  // The server is the real lock: if it says the PIN is needed (e.g. it
  // restarted, or the page's own note was edited), ask for it again.
  useEffect(() => {
    if (!web) return;
    return onPinNeeded(() => {
      write(session, OK_KEY, null);
      setOkFor(null);
    });
  }, []);

  // Lock again after 15 minutes without use.
  useEffect(() => {
    if (!web || !userId || !open) return;
    last.current = Date.now();
    const touch = () => {
      last.current = Date.now();
      write(session, OK_KEY, `${userId}:${last.current}`);
    };
    const events = ['pointerdown', 'keydown', 'scroll'];
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const t = setInterval(() => {
      if (Date.now() - last.current > IDLE_MS) {
        write(session, OK_KEY, null);
        setOkFor(null);
      }
    }, 30_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch));
      clearInterval(t);
    };
  }, [userId, open]);

  const unlock = useCallback(() => {
    if (!userId) return;
    write(session, OK_KEY, `${userId}:${Date.now()}`);
    setOkFor(userId);
    // Lists asked for before the PIN was entered were refused; load them now.
    refresh();
  }, [userId, refresh]);

  return { needed: web && !!userId && !open, unlock };
}

export function PinGate({ onUnlock }: { onUnlock: () => void }) {
  const c = useColors();
  const { signOut, session } = useAppData();
  const [state, setState] = useState<PinState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const resetting = read(local, RESET_KEY) === '1';

  const fetchState = useCallback(
    () =>
      getPinState()
        .then((s) => {
          setState(s);
          setFailed(null);
        })
        .catch((e) => setFailed(e instanceof Error ? e.message : 'Could not check your PIN.')),
    [],
  );
  const load = () => void fetchState();
  useEffect(() => {
    fetchState();
  }, [fetchState]);

  const forgot = async () => {
    if (!window.confirm('Forgot your PIN? You will be signed out. Sign in with Google again, then set a new PIN.')) return;
    write(local, RESET_KEY, '1');
    await signOut();
  };

  const done = () => {
    write(local, RESET_KEY, null);
    onUnlock();
  };

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 2)]}>
          <View style={[styles.badge, { backgroundColor: c.primarySoft }]}>
            <ShieldCheck size={28} color={c.onPrimarySoft} />
          </View>
          {failed ? (
            <>
              <AppText variant="title" style={styles.center}>
                {"Couldn't check your PIN"}
              </AppText>
              <Banner text={failed} />
              <Button label="Try again" onPress={load} style={{ marginTop: space.lg, alignSelf: 'stretch' }} />
            </>
          ) : !state ? (
            <ActivityIndicator color={c.primary} style={{ marginVertical: space.xxl }} />
          ) : !state.set || resetting ? (
            <CreatePin onDone={done} reset={state.set} />
          ) : (
            <EnterPin locked={state.locked} onDone={done} onForgot={forgot} />
          )}
          <AppText variant="caption" color={c.textMuted} style={[styles.center, { marginTop: space.xl }]}>
            Signed in as {session?.user.email}
          </AppText>
        </View>
      </ScrollView>
    </View>
  );
}

function EnterPin({ locked, onDone, onForgot }: { locked: boolean; onDone: () => void; onForgot: () => void }) {
  const c = useColors();
  const [pin, setPinValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(locked ? 'Too many wrong tries. Use Forgot PIN to sign in again and set a new one.' : null);
  const [blocked, setBlocked] = useState(locked);

  const submit = async (value: string) => {
    if (busy || blocked || value.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const r = await checkPin(value);
      if (r.ok) return onDone();
      setPinValue('');
      if (r.left <= 0) {
        setBlocked(true);
        setError('Too many wrong tries. Use Forgot PIN to sign in again and set a new one.');
      } else setError(`Wrong PIN. ${r.left} ${r.left === 1 ? 'try' : 'tries'} left.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not check your PIN.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <AppText variant="title" style={styles.center}>
        Enter your security PIN
      </AppText>
      <AppText color={c.textMuted} style={[styles.center, { marginTop: space.xs, marginBottom: space.xl }]}>
        Your documents stay locked until you enter it.
      </AppText>
      {!blocked ? <PinInput value={pin} onChange={setPinValue} onDone={submit} error={!!error} /> : null}
      {error ? (
        <View style={{ marginTop: space.lg, alignSelf: 'stretch' }}>
          <Banner text={error} />
        </View>
      ) : null}
      {!blocked ? (
        <Button label="Unlock" icon={KeyRound} loading={busy} disabled={pin.length !== 6} onPress={() => submit(pin)} style={{ marginTop: space.xl, alignSelf: 'stretch' }} />
      ) : null}
      <Pressable onPress={onForgot} accessibilityRole="button" style={{ marginTop: space.lg, padding: space.sm }}>
        <AppText variant="label" color={c.primary} style={{ fontFamily: font.semibold }}>
          Forgot PIN?
        </AppText>
      </Pressable>
    </>
  );
}

function CreatePin({ onDone, reset }: { onDone: () => void; reset: boolean }) {
  const c = useColors();
  const [first, setFirst] = useState<string | null>(null);
  const [pin, setPinValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const next = async (value: string) => {
    if (value.length !== 6 || busy) return;
    if (!first) {
      if (/^(\d)\1{5}$/.test(value) || '0123456789'.includes(value) || '9876543210'.includes(value)) {
        setError('Too easy to guess. Avoid 111111 or 123456.');
        setPinValue('');
        return;
      }
      setError(null);
      setFirst(value);
      setPinValue('');
      return;
    }
    if (value !== first) {
      setError("The PINs don't match. Try again.");
      setFirst(null);
      setPinValue('');
      return;
    }
    setBusy(true);
    try {
      await setPin(value);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your PIN.');
      setFirst(null);
      setPinValue('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <AppText variant="title" style={styles.center}>
        {first ? 'Enter it once more' : reset ? 'Set a new security PIN' : 'Create your security PIN'}
      </AppText>
      <AppText color={c.textMuted} style={[styles.center, { marginTop: space.xs, marginBottom: space.xl }]}>
        {first ? 'To make sure it is right.' : '6 digits. You will enter it each time you open CareKagaz on the web.'}
      </AppText>
      <PinInput key={first ? 'confirm' : 'first'} value={pin} onChange={setPinValue} onDone={next} error={!!error} />
      {error ? (
        <View style={{ marginTop: space.lg, alignSelf: 'stretch' }}>
          <Banner text={error} />
        </View>
      ) : null}
      <Button
        label={first ? 'Save PIN' : 'Next'}
        loading={busy}
        disabled={pin.length !== 6}
        onPress={() => next(pin)}
        style={{ marginTop: space.xl, alignSelf: 'stretch' }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  card: { width: '100%', maxWidth: 420, alignItems: 'center', padding: space.xxl, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth },
  badge: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: space.lg },
  center: { textAlign: 'center' },
});
