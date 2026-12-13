import { File } from 'expo-file-system';
import { useRef, type ComponentType, type Ref } from 'react';
import { View } from 'react-native';
import { WebView as RNWebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';

// The package's class types don't line up with React 19's; describe what we use.
type Handle = { injectJavaScript: (js: string) => void };
const WebView = RNWebView as unknown as ComponentType<WebViewProps & { ref?: Ref<Handle> }>;

import { pdfHtml } from '@/lib/pdfHtml';

/** Shows every page of a PDF inside the app (local file URI from loadPaper). */
export function PdfView({ uri, onFail }: { uri: string; title: string; onFail?: () => void }) {
  const web = useRef<Handle>(null);

  async function onMessage(e: WebViewMessageEvent) {
    let m: { type: string };
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (m.type === 'ready') {
      try {
        const b64 = await new File(uri).base64();
        web.current?.injectJavaScript(`window.showPdf(${JSON.stringify(b64)}); true;`);
      } catch {
        onFail?.();
      }
    } else if (m.type === 'error') onFail?.();
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#2A2F2E' }}>
      <WebView
        ref={web}
        originWhitelist={['*']}
        source={{ html: pdfHtml, baseUrl: 'https://carekagaz.expo.app/' }}
        onMessage={onMessage}
        onError={() => onFail?.()}
        style={{ flex: 1, backgroundColor: '#2A2F2E' }}
        setBuiltInZoomControls
        setDisplayZoomControls={false}
      />
    </View>
  );
}
