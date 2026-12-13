import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { Check, Copy, FileUp, KeyRound, Link2, Link2Off, Send } from '@/components/icons';
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, Share, StyleSheet, View } from 'react-native';

import { PinInput } from '@/components/PinInput';
import { Header, Screen } from '@/components/Screen';
import { AppText, Banner, Button, Card, Chip, SectionTitle, tap } from '@/components/ui';
import { shareLink, stopSharing, type ShareLink } from '@/lib/api';
import { sharePaper } from '@/lib/files';
import { useDocument } from '@/lib/useDocument';
import { radius, space, useColors } from '@/theme';

const LENGTHS = [
  { hours: 24, label: '1 day' },
  { hours: 24 * 7, label: '7 days' },
  { hours: 24 * 30, label: '30 days' },
];

function until(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** Send the file itself, or a private link that stops working after a while. */
export default function ShareDocument() {
  const c = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { doc } = useDocument(id);
  const [hours, setHours] = useState(24);
  const [link, setLink] = useState<ShareLink | null>(null);
  const [busy, setBusy] = useState<'file' | 'link' | 'stop' | null>(null);
  const [copied, setCopied] = useState(false);
  // Optional: the person opening the link must type this PIN. Sent separately.
  const [usePin, setUsePin] = useState(false);
  const [pin, setPin] = useState('');
  const [note, setNote] = useState<{ text: string; tone: 'danger' | 'success' } | null>(null);

  if (!doc) {
    return (
      <Screen>
        <Header title="Share" back />
        <ActivityIndicator color={c.primary} />
      </Screen>
    );
  }
  const d = doc;

  async function act(kind: 'file' | 'link' | 'stop', fn: () => Promise<void>) {
    tap();
    setBusy(kind);
    setNote(null);
    try {
      await fn();
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : 'Something went wrong. Please try again.', tone: 'danger' });
    } finally {
      setBusy(null);
    }
  }

  const message = (l: ShareLink) =>
    `${d.title}: ${l.url}\n(Link works until ${until(l.expires_at)}${l.has_pin ? '. It asks for a PIN; I will tell you the PIN separately' : ''})`;

  async function sendLink(l: ShareLink) {
    if (Platform.OS === 'web') {
      const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
      if (nav.share) {
        await nav.share({ title: d.title, text: message(l), url: l.url }).catch(() => {});
        return;
      }
      await copy(l);
      return;
    }
    await Share.share({ message: message(l) });
  }

  async function copy(l: ShareLink) {
    await Clipboard.setStringAsync(l.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Screen>
      <Header title="Share" back subtitle={d.title} />

      <SectionTitle title="Send the file" />
      <Card>
        <View style={styles.optionTop}>
          <View style={[styles.icon, { backgroundColor: c.primarySoft }]}>
            <FileUp size={20} color={c.onPrimarySoft} />
          </View>
          <View style={{ flex: 1 }}>
            <AppText variant="bodyStrong">A copy of the file</AppText>
            <AppText variant="caption" color={c.textMuted}>
              Send it on WhatsApp, email or save it to Drive. They keep the copy.
            </AppText>
          </View>
        </View>
        <Button
          label="Send file"
          icon={Send}
          kind="tonal"
          loading={busy === 'file'}
          onPress={() => act('file', () => sharePaper(d))}
          style={{ marginTop: space.lg }}
        />
      </Card>

      <SectionTitle title="Safe link" style={{ marginTop: space.xxxl }} />
      <Card>
        <View style={styles.optionTop}>
          <View style={[styles.icon, { backgroundColor: c.goldSoft }]}>
            <Link2 size={20} color={c.gold} />
          </View>
          <View style={{ flex: 1 }}>
            <AppText variant="bodyStrong">A link that runs out</AppText>
            <AppText variant="caption" color={c.textMuted}>
              For an agent, doctor or office. Anyone with the link can open only this document, and only until it ends.
            </AppText>
          </View>
        </View>

        <AppText variant="label" color={c.textMuted} style={{ marginTop: space.lg, marginBottom: space.sm }}>
          Link works for
        </AppText>
        <View style={styles.chips}>
          {LENGTHS.map((o) => (
            <Chip key={o.hours} label={o.label} selected={hours === o.hours} onPress={() => setHours(o.hours)} />
          ))}
        </View>

        <Pressable
          onPress={() => {
            tap();
            setUsePin((v) => !v);
            setLink(null);
          }}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: usePin }}
          style={styles.pinToggle}>
          <View style={[styles.box, { borderColor: usePin ? c.primary : c.textFaint, backgroundColor: usePin ? c.primary : 'transparent' }]}>
            {usePin ? <Check size={14} color="#FFFFFF" strokeWidth={3} /> : null}
          </View>
          <View style={{ flex: 1 }}>
            <AppText variant="bodyStrong">Protect with a PIN</AppText>
            <AppText variant="caption" color={c.textMuted}>
              Optional. The link opens only after this PIN is typed. Tell the PIN on a call or a separate message.
            </AppText>
          </View>
        </Pressable>
        {usePin ? (
          <View style={{ marginTop: space.md, alignItems: 'center', gap: space.sm }}>
            <PinInput value={pin} onChange={setPin} length={4} label="Link PIN" autoFocus />
            <AppText variant="caption" color={c.textMuted}>
              4 digits
            </AppText>
          </View>
        ) : null}

        {link ? (
          <View style={[styles.linkBox, { backgroundColor: c.inset, borderColor: c.border }]}>
            <AppText variant="label" numberOfLines={1} selectable>
              {link.url.replace(/^https?:\/\//, '')}
            </AppText>
            <AppText variant="caption" color={c.textMuted} style={{ marginTop: 2 }}>
              Works until {until(link.expires_at)}
              {link.has_pin ? ` · PIN ${pin}` : ''}
            </AppText>
            <View style={styles.linkActions}>
              <Button label={copied ? 'Copied' : 'Copy'} icon={copied ? Check : Copy} kind="outline" onPress={() => copy(link)} style={{ flex: 1 }} />
              <Button label="Send" icon={Send} onPress={() => act("link", () => sendLink(link))} style={{ flex: 1 }} />
            </View>
          </View>
        ) : null}

        <Button
          label={link ? 'Make a new link' : usePin ? 'Create PIN link' : 'Create link'}
          icon={usePin ? KeyRound : Link2}
          kind={link ? 'ghost' : 'primary'}
          loading={busy === 'link'}
          disabled={usePin && pin.length !== 4}
          onPress={() =>
            act('link', async () => {
              const l = await shareLink(d.id, hours, usePin ? pin : undefined);
              setLink(l);
              await sendLink(l);
            })
          }
          style={{ marginTop: space.lg }}
        />
      </Card>

      <Button
        label="Stop all links for this document"
        icon={Link2Off}
        kind="danger"
        loading={busy === 'stop'}
        onPress={() =>
          act('stop', async () => {
            await stopSharing(d.id);
            setLink(null);
            setNote({ text: 'All links for this document have stopped working.', tone: 'success' });
          })
        }
        style={{ marginTop: space.xl }}
      />

      {note ? (
        <View style={{ marginTop: space.lg }}>
          <Banner text={note.text} tone={note.tone} />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  optionTop: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  icon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  linkBox: { marginTop: space.lg, padding: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  pinToggle: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start', marginTop: space.lg, paddingVertical: space.xs },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  linkActions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
});
