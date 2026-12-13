// A tiny page that draws every page of a PDF with pdf.js. Used inside an
// iframe on the web and a WebView on phones, so PDFs open inside the app on
// every browser (Android Chrome can't show PDFs in a frame by itself).
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174';

export const pdfHtml = `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5, user-scalable=yes">
<style>
  html,body{margin:0;background:#2A2F2E;font-family:-apple-system,system-ui,sans-serif}
  #pages{display:flex;flex-direction:column;align-items:center;gap:12px;padding:12px 0 24px}
  canvas{display:block;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.35);max-width:calc(100% - 24px);height:auto}
  .msg{color:#E8ECEB;text-align:center;padding:48px 24px;font-size:15px;line-height:1.5}
</style>
<script src="${PDFJS}/pdf.min.js"></script>
</head><body>
<div id="pages"><div class="msg">Opening…</div></div>
<script>
  function post(m){ try{ (window.ReactNativeWebView||window.parent).postMessage(JSON.stringify(m), '*'); }catch(e){} }
  function toBytes(b64){ var s=atob(b64), a=new Uint8Array(s.length); for(var i=0;i<s.length;i++) a[i]=s.charCodeAt(i); return a; }
  window.showPdf = async function(data){
    var box = document.getElementById('pages');
    try {
      if (!window.pdfjsLib) throw new Error('viewer');
      pdfjsLib.GlobalWorkerOptions.workerSrc = '${PDFJS}/pdf.worker.min.js';
      var bytes = typeof data === 'string' ? toBytes(data) : new Uint8Array(data);
      var pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
      box.innerHTML = '';
      var ratio = Math.min(window.devicePixelRatio || 1, 2.5);
      var width = Math.min(document.documentElement.clientWidth - 24, 900);
      for (var n = 1; n <= pdf.numPages; n++) {
        var page = await pdf.getPage(n);
        var base = page.getViewport({ scale: 1 });
        var vp = page.getViewport({ scale: (width / base.width) * ratio });
        var c = document.createElement('canvas');
        c.width = vp.width; c.height = vp.height; c.style.width = width + 'px';
        box.appendChild(c);
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      }
      post({ type: 'done', pages: pdf.numPages });
    } catch (e) {
      box.innerHTML = '<div class="msg">This PDF could not be shown here.<br>Use the button below to open it.</div>';
      post({ type: 'error' });
    }
  };
  post({ type: 'ready' });
</script>
</body></html>`;

let warmed = false;
/** Website: start downloading the PDF viewer in the background, so opening a
 * PDF doesn't wait for it. (Phones keep it in the WebView's own cache.) */
export function warmPdfViewer(): void {
  if (warmed || typeof document === 'undefined' || !document.head) return;
  warmed = true;
  for (const f of ['pdf.min.js', 'pdf.worker.min.js']) {
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.href = `${PDFJS}/${f}`;
    document.head.appendChild(link);
  }
}
