// Phone: download every document as one ZIP, then let the person save it
// (Files, Drive, WhatsApp to self...).
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { authHeaders, exportUrl } from './api';

export async function downloadBackup(): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  const target = new File(Paths.cache, `CareKagaz backup ${day}.zip`);
  if (target.exists) target.delete();
  let f: File;
  try {
    f = await File.downloadFileAsync(exportUrl(), target, { headers: await authHeaders(), idempotent: true });
  } catch {
    throw new Error('Could not download the backup. Check your internet and try again.');
  }
  await Sharing.shareAsync(f.uri, { mimeType: 'application/zip', dialogTitle: 'Save your CareKagaz backup', UTI: 'public.zip-archive' });
}
