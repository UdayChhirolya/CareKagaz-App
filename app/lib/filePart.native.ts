// On phones, Expo SDK 58 installs expo/fetch as the global fetch. It does not
// accept React Native's old {uri, name, type} form parts, so uploads failed
// with "Can't reach CareKagaz". Expo's File is a real Blob and works.
import { File, Paths } from 'expo-file-system';

const EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/3gpp': '3gp',
};

/** A local file as a form part, with a file name whose extension matches its type. */
export function filePart(uri: string, mimeType: string): Blob {
  const src = new File(uri);
  const ext = EXT[mimeType];
  if (ext && src.name.toLowerCase().endsWith(`.${ext}`)) return src;
  // Shared files (content://) and some pickers give names with no extension.
  const copy = new File(Paths.cache, `upload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext ?? 'bin'}`);
  src.copy(copy);
  return copy;
}
