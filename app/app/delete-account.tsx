// Delete my account: removes everything this person stored in CareKagaz and
// their sign-in. Three steps, since it can't be undone: type DELETE, get a
// 6-digit code at the account's own email, enter it.
import { Mail, Trash2 } from '@/components/icons';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { PinInput } from '@/components/PinInput';
import { Header, Screen } from '@/components/Screen';
import { AppText, Banner, Button, Card, TextField } from '@/components/ui';
import { deleteAccount, sendDeleteCode } from '@/lib/api';
import { useAppData } from '@/lib/store';
import { space, useColors } from '@/theme';

const GONE = [
  'Every document, note, photo and video, including Recently deleted',
  'All family members and their emergency details',
  'Reminders, question history and your profile photo',
  'Family access you gave to others, and access others gave you',
  'Your CareKagaz sign-in',
];
const RESEND_AFTER = 60;

export default function DeleteAccount() {
  const c = useColors();
  const { signOut, session } = useAppData();
  const [typed, setTyped] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState<'send' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = typed.trim().toUpperCase() === 'DELETE';

  // countdown before another code can be asked for
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function send() {
    if (!ready || busy) return;
    setBusy('send');
    setError(null);
    try {
      const r = await sendDeleteCode();
      setSentTo(r.sent_to);
      setCode('');
      setWait(RESEND_AFTER);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send the code. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  async function remove(value = code) {
    if (value.length !== 6 || busy) return;
    setBusy('delete');
    setError(null);
    try {
      await deleteAccount(value);
      await signOut(); // also clears everything kept on this device
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete. Please try again.');
      setCode('');
      setBusy(null);
    }
  }

  return (
    <Screen>
      <Header back title="Delete my account" subtitle={session?.user.email ?? undefined} />
      <Banner text="This can't be undone. Download a copy first (Profile › Download all) if you may need anything later." />
      <Card style={{ marginTop: space.lg }}>
        <AppText variant="bodyStrong" style={{ marginBottom: space.sm }}>
          What gets deleted, for good
        </AppText>
        {GONE.map((line) => (
          <AppText key={line} color={c.textMuted} style={{ marginTop: space.xs }}>
            {`•  ${line}`}
          </AppText>
        ))}
      </Card>

      {!sentTo ? (
        <>
          <TextField
            label="Step 1 · Type DELETE to confirm"
            value={typed}
            onChangeText={setTyped}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder="DELETE"
            style={{ marginTop: space.xl }}
          />
          <AppText variant="caption" color={c.textMuted} style={{ marginTop: space.md }}>
            Step 2 · We email a 6-digit code to your account&apos;s email. Only someone who can open that inbox can delete this account.
          </AppText>
          {error ? (
            <View style={{ marginTop: space.md }}>
              <Banner text={error} />
            </View>
          ) : null}
          <Button label="Email me the code" icon={Mail} kind="danger" disabled={!ready} loading={busy === 'send'} onPress={send} style={{ marginTop: space.xl }} />
        </>
      ) : (
        <>
          <AppText variant="title" style={{ textAlign: 'center', marginTop: space.xxl }}>
            Enter the code
          </AppText>
          <AppText color={c.textMuted} style={{ textAlign: 'center', marginTop: space.sm, marginBottom: space.xl }}>
            {`We sent a 6-digit code to ${sentTo}. It works for 10 minutes. Check Spam if you don't see it.`}
          </AppText>
          <PinInput value={code} onChange={setCode} onDone={remove} error={!!error} label="Code from email" />
          {error ? (
            <View style={{ marginTop: space.lg }}>
              <Banner text={error} />
            </View>
          ) : null}
          <Button
            label="Delete my account"
            icon={Trash2}
            kind="danger"
            disabled={code.length !== 6}
            loading={busy === 'delete'}
            onPress={() => remove()}
            style={{ marginTop: space.xl }}
          />
          <Button
            label={wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
            kind="ghost"
            disabled={wait > 0 || busy !== null}
            onPress={send}
            style={{ marginTop: space.sm }}
          />
        </>
      )}
    </Screen>
  );
}
