// The website uploads browser File objects directly; see filePart.native.ts.
export function filePart(_uri: string, _mimeType: string): Blob {
  throw new Error('filePart is only used on phones');
}
