// The pieces that carry CareKagaz's look: the tear-off date block and the
// real scan thumbnail.
import { FileText, NotebookPen } from '@/components/icons';
import { useEffect, useState } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';

import { authHeaders, documentFileUrl, documentThumbUrl, type DocumentSummary } from '@/lib/api';
import { categoryMeta, dateParts, urgency } from '@/lib/documents';
import { font, radius, useColors, useTheme } from '@/theme';

import { AppText } from './ui';

/** A wall-calendar leaf: month on a coloured strip, the day large below. */
export function DateBlock({ iso, days, size = 52 }: { iso: string | null; days: number | null; size?: number }) {
  const c = useColors();
  const dark = useTheme().scheme === 'dark';
  const p = dateParts(iso);
  const u = urgency(days);
  const strip = u === 'expired' ? c.danger : u === 'soon' ? c.warning : c.primary;
  return (
    <View
      accessible
      accessibilityLabel={p ? `${p.day} ${p.month} ${p.year}` : 'No date'}
      style={[styles.leaf, { width: size, borderColor: c.border, backgroundColor: c.surface }]}>
      <View style={[styles.strip, { backgroundColor: strip }]}>
        <AppText style={styles.month} color={dark ? c.bg : '#FFFFFF'}>
          {p?.month ?? '—'}
        </AppText>
      </View>
      <AppText tabular style={[styles.day, { fontSize: size * 0.42, lineHeight: size * 0.52 }]}>
        {p?.day ?? '–'}
      </AppText>
    </View>
  );
}

const cache = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

/** Loads a saved document's image with the user's token (web needs a blob URL).
 * Small sizes get the server's thumbnail instead of the full photo. */
function useDocImage(id: string, enabled: boolean, small: boolean) {
  const url = small ? documentThumbUrl(id) : documentFileUrl(id);
  const [src, setSrc] = useState<{ uri: string; headers?: Record<string, string> } | null>(() =>
    cache.has(url) ? { uri: cache.get(url)! } : null,
  );
  useEffect(() => {
    if (!enabled || cache.has(url)) return;
    let alive = true;
    (async () => {
      const headers = await authHeaders();
      if (Platform.OS !== 'web') {
        if (alive) setSrc({ uri: url, headers });
        return;
      }
      // The same document often shows twice on one screen: fetch it once.
      let job = pending.get(url);
      if (!job) {
        job = (async () => {
          try {
            const res = await fetch(url, { headers });
            if (!res.ok) return null;
            const blobUrl = URL.createObjectURL(await res.blob());
            cache.set(url, blobUrl);
            return blobUrl;
          } catch {
            return null; // keep the placeholder
          } finally {
            pending.delete(url);
          }
        })();
        pending.set(url, job);
      }
      const blobUrl = await job;
      if (alive && blobUrl) setSrc({ uri: blobUrl });
    })();
    return () => {
      alive = false;
    };
  }, [url, enabled]);
  return src;
}

export function DocThumb({
  doc,
  width = 44,
  height = 56,
}: {
  doc: Pick<DocumentSummary, 'id' | 'category' | 'mime_type'>;
  width?: number;
  height?: number;
}) {
  const c = useColors();
  const isImage = doc.mime_type?.startsWith('image/');
  const isNote = doc.mime_type === 'text/plain';
  const src = useDocImage(doc.id, isImage, Math.max(width, height) <= 100);
  const Icon = isNote ? NotebookPen : isImage ? (categoryMeta[doc.category]?.icon ?? FileText) : FileText;
  return (
    <View style={[styles.thumb, { width, height, backgroundColor: isNote ? c.goldSoft : c.surface, borderColor: c.border }]}>
      {src ? (
        <Image source={src} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityIgnoresInvertColors />
      ) : (
        <Icon size={Math.min(width, height) * 0.42} color={isNote ? c.gold : c.textFaint} strokeWidth={1.7} />
      )}
      {!isImage && !isNote ? (
        <View style={[styles.pdf, { backgroundColor: c.danger }]}>
          <AppText style={styles.pdfText} color="#FFFFFF">
            PDF
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  leaf: { borderRadius: radius.sm, borderWidth: 1, overflow: 'hidden', alignItems: 'center' },
  strip: { alignSelf: 'stretch', alignItems: 'center', paddingVertical: 2 },
  month: { fontFamily: font.bold, fontSize: 10, lineHeight: 13, letterSpacing: 0.8 },
  day: { fontFamily: font.semibold, letterSpacing: -0.5, paddingBottom: 3 },
  thumb: {
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pdf: { position: 'absolute', bottom: 3, right: 3, borderRadius: 3, paddingHorizontal: 3 },
  pdfText: { fontFamily: font.bold, fontSize: 8, lineHeight: 11 },
});
