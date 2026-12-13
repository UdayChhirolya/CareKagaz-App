import { router, useLocalSearchParams } from 'expo-router';
import { Download, ExternalLink, Share2, X } from '@/components/icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PdfView } from '@/components/PdfView';
import { AppText, Banner, Button } from '@/components/ui';
import type { DocumentSummary } from '@/lib/api';
import { downloadPaper, loadPaper, openLoadedPaper, openPaper, sharePaper } from '@/lib/files';
import { loadPinnedList } from '@/lib/offline';
import { useDocument } from '@/lib/useDocument';
import { font, space } from '@/theme';

const INK = '#0B0F19';

/** Full-screen view of a paper: photos inside the app, PDFs in a viewer. */
export default function ViewPaper() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { doc: online, error: loadError } = useDocument(id);
  // With no internet, pinned documents still open from the copy on the phone.
  const [offline, setOffline] = useState<DocumentSummary | null>(null);
  useEffect(() => {
    if (loadError && !online) loadPinnedList().then((l) => setOffline(l.find((d) => d.id === id) ?? null));
  }, [loadError, online, id]);
  const doc = online ?? offline;
  const { width, height } = useWindowDimensions();
  const [src, setSrc] = useState<{ uri: string; headers?: Record<string, string> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pdfFailed, setPdfFailed] = useState(false);
  const isWeb = Platform.OS === 'web';

  useEffect(() => {
    if (!doc) return;
    let alive = true;
    (async () => {
      try {
        const url = await loadPaper(doc);
        if (alive) setSrc({ uri: url });
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'Could not load this document.');
      }
    })();
    return () => {
      alive = false;
    };
  }, [doc, isWeb]);

  const close = () => (router.canGoBack() ? router.back() : router.replace(`/document/${id}`));
  const isPdf = doc?.mime_type === 'application/pdf';

  async function act(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: INK }}>
      <View style={styles.bar}>
        <Bar icon={X} label="Close" onPress={close} />
        <AppText numberOfLines={1} style={styles.title} color="#FFFFFF">
          {doc?.title ?? ''}
        </AppText>
        {doc ? (
          <>
            {isWeb ? <Bar icon={Download} label="Download" onPress={() => act(() => downloadPaper(doc))} /> : null}
            <Bar icon={Share2} label="Share" onPress={() => act(() => sharePaper(doc))} />
          </>
        ) : null}
      </View>

      {error ? (
        <View style={{ padding: space.xl }}>
          <Banner text={error} />
        </View>
      ) : null}

      <View style={{ flex: 1 }}>
        {!doc || !src ? (
          <ActivityIndicator color="#FFFFFF" style={{ marginTop: space.huge }} />
        ) : isPdf ? (
          <View style={{ flex: 1 }}>
            <PdfView uri={src.uri} title={doc.title} onFail={() => setPdfFailed(true)} />
            {pdfFailed ? (
              <View style={styles.pdfBar}>
                <Button
                  label={isWeb ? 'Open PDF in a new tab' : 'Open in another app'}
                  icon={ExternalLink}
                  onPress={() => openLoadedPaper(doc) || act(() => openPaper(doc))}
                />
              </View>
            ) : null}
          </View>
        ) : (
          <ScrollView
            maximumZoomScale={4}
            minimumZoomScale={1}
            centerContent
            contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Image source={src!} style={{ width, height: height - 120 }} resizeMode="contain" accessibilityLabel={doc.title} />
          </ScrollView>
        )}
      </View>
    </SafeAreaView>
  );
}

function Bar({ icon: Icon, label, onPress }: { icon: typeof X; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={styles.btn}>
      <Icon size={22} color="#FFFFFF" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, height: 56 },
  title: { flex: 1, fontFamily: font.semibold, fontSize: 16 },
  btn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  pdfBar: { padding: space.lg, backgroundColor: INK },
});
