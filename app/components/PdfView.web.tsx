import { createElement, useEffect, useRef } from 'react';
import { View } from 'react-native';

import { pdfHtml } from '@/lib/pdfHtml';

/** Shows every page of a PDF inside the app (blob URL from loadPaper). */
export function PdfView({ uri, title, onFail }: { uri: string; title: string; onFail?: () => void }) {
  const frame = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    let alive = true;
    const onMessage = async (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || typeof e.data !== 'string') return;
      const m = JSON.parse(e.data) as { type: string };
      if (m.type === 'ready') {
        try {
          const bytes = await (await fetch(uri)).arrayBuffer();
          if (alive) (frame.current?.contentWindow as unknown as { showPdf: (b: ArrayBuffer) => void }).showPdf(bytes);
        } catch {
          onFail?.();
        }
      } else if (m.type === 'error') onFail?.();
    };
    window.addEventListener('message', onMessage);
    return () => {
      alive = false;
      window.removeEventListener('message', onMessage);
    };
  }, [uri, onFail]);

  return (
    <View style={{ flex: 1 }}>
      {createElement('iframe', {
        ref: frame,
        srcDoc: pdfHtml,
        title,
        style: { flex: 1, border: 'none', width: '100%', height: '100%', background: '#2A2F2E' },
      })}
    </View>
  );
}
