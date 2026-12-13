// Change the website security PIN: the current one, then the new one twice.
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { PinInput } from '@/components/PinInput';
import { Header, Screen } from '@/components/Screen';
import { AppText, Banner, Button } from '@/components/ui';
import { setPin } from '@/lib/api';
import { space, useColors } from '@/theme';

type Step = 'current' | 'new' | 'again';

export default function ChangePin() {
  const c = useColors();
  const [step, setStep] = useState<Step>('current');
  const [current, setCurrent] = useState('');
  const [fresh, setFresh] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; tone: 'danger' | 'success' } | null>(null);

  const next = async (v: string) => {
    if (v.length !== 6 || busy) return;
    setMsg(null);
    if (step === 'current') {
      setCurrent(v);
      setValue('');
      return setStep('new');
    }
    if (step === 'new') {
      if (/^(\d)\1{5}$/.test(v) || '0123456789'.includes(v) || '9876543210'.includes(v)) {
        setValue('');
        return setMsg({ text: 'Too easy to guess. Avoid 111111 or 123456.', tone: 'danger' });
      }
      setFresh(v);
      setValue('');
      return setStep('again');
    }
    if (v !== fresh) {
      setValue('');
      setStep('new');
      return setMsg({ text: "The PINs don't match. Enter the new PIN again.", tone: 'danger' });
    }
    setBusy(true);
    try {
      await setPin(v, current);
      setMsg({ text: 'Your security PIN is changed.', tone: 'success' });
      setTimeout(() => router.back(), 900);
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Could not change the PIN.', tone: 'danger' });
      setStep('current');
      setValue('');
    } finally {
      setBusy(false);
    }
  };

  const title = step === 'current' ? 'Enter your current PIN' : step === 'new' ? 'Choose a new 6-digit PIN' : 'Enter the new PIN again';
  return (
    <Screen>
      <Header back title="Security PIN" subtitle="Asked each time you open CareKagaz on the web." />
      <AppText variant="title" style={{ textAlign: 'center', marginTop: space.xl, marginBottom: space.xl }}>
        {title}
      </AppText>
      <PinInput key={step} value={value} onChange={setValue} onDone={next} error={msg?.tone === 'danger'} />
      {msg ? (
        <View style={{ marginTop: space.lg }}>
          <Banner text={msg.text} tone={msg.tone} />
        </View>
      ) : null}
      <Button label={step === 'again' ? 'Save new PIN' : 'Next'} loading={busy} disabled={value.length !== 6} onPress={() => next(value)} style={{ marginTop: space.xl }} />
      <AppText variant="caption" color={c.textMuted} style={{ textAlign: 'center', marginTop: space.lg }}>
        Forgot it? Sign out, sign in with Google again, and use Forgot PIN on the lock screen.
      </AppText>
    </Screen>
  );
}
