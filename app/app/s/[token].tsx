import { useLocalSearchParams } from 'expo-router';
import { Download, KeyRound, Link2Off, ShieldCheck } from '@/components/icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PdfView } from '@/components/PdfView';
import { PinInput } from '@/components/PinInput';
import { AppText, Banner, Button, Card } from '@/components/ui';
import { getShared, sharedFileUrl, unlockShared, type SharedDocument } from '@/lib/api';
import { categoryMeta, formatDate } from '@/lib/documents';
import { elevation, font, radius, space, useColors } from '@/theme';

/** What someone sees when they open a safe link. No sign-in needed. */
export default function SharedPage() {
  const c = useColors();
  const { token } = useLocalSearchParams<{ token: string }>();
  const { width } = useWindowDimensions();
  const [doc, setDoc] = useState<SharedDocument | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getShared(token)
      .then(setDoc)
      .catch((e) => setError(e instanceof Error ? e.message : 'This link could not be opened.'));
  }, [token]);

  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const unlock = async (value: string) => {
    if (value.length !== 4 || unlocking) return;
    setUnlocking(true);
    setPinError(null);
    try {
      setDoc(await unlockShared(token, value));
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 404) setError(e instanceof Error ? e.message : 'This link was locked.');
      else setPinError(e instanceof Error ? e.message : 'Wrong PIN.');
      setPin('');
    } finally {
      setUnlocking(false);
    }
  };

  const fileUrl = sharedFileUrl(token, doc?.key);
  const isPdf = doc?.mime_type === 'application/pdf';
  const ends = doc ? new Date(doc.expires_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={[styles.bar, { borderBottomColor: c.border }]}>
        <ShieldCheck size={20} color={c.primary} />
        <AppText style={{ fontFamily: font.serifBold, fontSize: 18 }}>CareKagaz</AppText>
        <AppText variant="caption" color={c.textMuted} style={{ marginLeft: 'auto' }}>
          Shared document
        </AppText>
      </View>

      {error ? (
        <View style={styles.center}>
          <Card style={{ alignItems: 'center', maxWidth: 420 }}>
            <Link2Off size={28} color={c.textMuted} />
            <AppText variant="title" style={{ marginTop: space.md, textAlign: 'center' }}>
              Link not available
            </AppText>
            <AppText color={c.textMuted} style={{ marginTop: space.xs, textAlign: 'center' }}>
              {error}
            </AppText>
          </Card>
        </View>
      ) : !doc ? (
        <ActivityIndicator color={c.primary} style={{ marginTop: space.huge }} />
      ) : doc.needs_pin && !doc.key ? (
        <View style={styles.center}>
          <Card style={{ alignItems: 'center', maxWidth: 420, width: '100%' }}>
            <KeyRound size={28} color={c.primary} />
            <AppText variant="title" style={{ marginTop: space.md, textAlign: 'center' }}>
              Enter the PIN
            </AppText>
            <AppText color={c.textMuted} style={{ marginTop: space.xs, marginBottom: space.xl, textAlign: 'center' }}>
              This document is protected. Ask the person who sent the link for its 4-digit PIN.
            </AppText>
            <PinInput value={pin} onChange={setPin} length={4} onDone={unlock} error={!!pinError} label="Link PIN" />
            {pinError ? (
              <View style={{ marginTop: space.lg, alignSelf: 'stretch' }}>
                <Banner text={pinError} />
              </View>
            ) : null}
            <Button label="Open" loading={unlocking} disabled={pin.length !== 4} onPress={() => unlock(pin)} style={{ marginTop: space.xl, alignSelf: 'stretch' }} />
          </Card>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={[styles.head, { maxWidth: 760 }]}>
            <AppText variant="title">{doc.title}</AppText>
            <AppText color={c.textMuted} style={{ marginTop: 2 }}>
              {[categoryMeta[doc.category]?.label, doc.issuer, formatDate(doc.document_date)].filter(Boolean).join(' · ')}
            </AppText>
            <View style={[styles.ends, { backgroundColor: c.goldSoft }]}>
              <AppText variant="caption" color={c.gold} style={{ fontFamily: font.semibold }}>
                This link works until {ends}
              </AppText>
            </View>
          </View>

          <View style={[styles.viewer, { backgroundColor: c.inset }, elevation(c, 1)]}>
            {isPdf ? (
              <PdfView uri={fileUrl} title={doc.title} />
            ) : (
              <Image source={{ uri: fileUrl }} style={{ width: '100%', height: Math.max(420, width * 1.1) }} resizeMode="contain" accessibilityLabel={doc.title} />
            )}
          </View>

          {Platform.OS === 'web' ? (
            <View style={styles.footer}>
              <Button label="Download" icon={Download} kind="outline" onPress={() => window.open(fileUrl, '_blank')} />
            </View>
          ) : null}
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.xl, height: 56, borderBottomWidth: StyleSheet.hairlineWidth },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  head: { width: '100%', alignSelf: 'center', paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: space.lg },
  ends: { alignSelf: 'flex-start', marginTop: space.md, paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill },
  viewer: { flex: 1, marginHorizontal: space.lg, borderRadius: radius.lg, overflow: 'hidden' },
  footer: { padding: space.lg, width: '100%', maxWidth: 760, alignSelf: 'center' },
});
