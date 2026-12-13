// Website: download every document as one ZIP.
import { authHeaders, exportUrl } from './api';

export async function downloadBackup(): Promise<void> {
  let res: Response;
  try {
    res = await fetch(exportUrl(), { headers: await authHeaders() });
  } catch {
    throw new Error("You're offline. Downloading a backup needs the internet.");
  }
  if (!res.ok) throw new Error('Could not make the backup. Please try again.');
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'CareKagaz backup.zip';
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
