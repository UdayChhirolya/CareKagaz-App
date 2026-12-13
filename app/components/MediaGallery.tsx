// Photos and videos attached to a note or document: pick them, show them as a
// grid, and open one full screen. Files are stored encrypted on the server and
// fetched with the signed-in user's token.
import * as ImagePicker from 'expo-image-picker';
import { Camera, ImagePlus, Play, Trash2, X } from '@/components/icons';
import { createElement, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';

import { authHeaders, mediaUrl, type Media, type PickedFile } from '@/lib/api';
import { openMedia } from '@/lib/files';
import { radius, space, useColors } from '@/theme';
import { AppText, tap } from './ui';

export const MAX_MEDIA = 10;
const MAX_VIDEO_MB = 40;

/** Let the person choose photos or videos from the gallery or the camera. */
export async function pickMedia(from: 'library' | 'camera', room: number): Promise<{ files: PickedFile[]; error?: string }> {
  if (room <= 0) return { files: [], error: `Up to ${MAX_MEDIA} photos and videos per document.` };
  if (from === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return { files: [], error: 'Allow camera access to take a photo or video.' };
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images', 'videos'], quality: 0.8, videoMaxDuration: 120 };
  const r =
    from === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: true, selectionLimit: room });
  if (r.canceled) return { files: [] };
  const tooBig = r.assets.filter((a) => a.type === 'video' && (a.fileSize ?? 0) > MAX_VIDEO_MB * 1024 * 1024);
  const files = r.assets
    .filter((a) => !tooBig.includes(a))
    .slice(0, room)
    .map((a, i) => {
      const video = a.type === 'video';
      const mimeType = a.mimeType ?? (video ? 'video/mp4' : 'image/jpeg');
      return { uri: a.uri, name: a.fileName ?? `${video ? 'video' : 'photo'}-${i + 1}.${mimeType.split('/')[1]}`, mimeType, file: a.file ?? null };
    });
  return { files, error: tooBig.length ? `Videos can be up to ${MAX_VIDEO_MB} MB. ${tooBig.length} left out.` : undefined };
}

/** The two "add" buttons: gallery, and camera on phones. */
export function AddMediaButtons({ onPick, disabled }: { onPick: (from: 'library' | 'camera') => void; disabled?: boolean }) {
  const c = useColors();
  const btn = (from: 'library' | 'camera', Icon: typeof Camera, label: string) => (
    <Pressable
      key={from}
      disabled={disabled}
      onPress={() => (tap(), onPick(from))}
      accessibilityRole="button"
      style={({ pressed }) => [styles.addBtn, { borderColor: c.border, backgroundColor: pressed ? c.insetPressed : c.surface, opacity: disabled ? 0.5 : 1 }]}>
      <Icon size={18} color={c.primary} />
      <AppText variant="label" color={c.primary}>
        {label}
      </AppText>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      {btn('library', ImagePlus, 'Photos & videos')}
      {Platform.OS !== 'web' ? btn('camera', Camera, 'Camera') : null}
    </View>
  );
}

/** A picked file before it's uploaded (the note screen). */
export function PickedTile({ file, onRemove }: { file: PickedFile; onRemove: () => void }) {
  const c = useColors();
  const video = file.mimeType.startsWith('video/');
  return (
    <View style={[styles.tile, { backgroundColor: c.inset }]}>
      {video ? <VideoBadge /> : <Image source={{ uri: file.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />}
      <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel="Remove" style={styles.remove} hitSlop={8}>
        <X size={14} color="#FFFFFF" />
      </Pressable>
    </View>
  );
}

// Web: fetched files become blob URLs, kept for the session.
const blobs = new Map<string, string>();

/** Where to load a stored photo or video from. Phones send the token as a header;
 * the website can't, so it fetches the file once and uses a blob URL. */
function useMediaSource(docId: string, m: Media, enabled = true) {
  const key = `${docId}/${m.id}`;
  const [src, setSrc] = useState<{ uri: string; headers?: Record<string, string> } | null>(() =>
    blobs.has(key) ? { uri: blobs.get(key)! } : null,
  );
  useEffect(() => {
    if (!enabled || blobs.has(key)) return;
    let alive = true;
    (async () => {
      const headers = await authHeaders();
      if (Platform.OS !== 'web') {
        if (alive) setSrc({ uri: mediaUrl(docId, m.id), headers });
        return;
      }
      try {
        const res = await fetch(mediaUrl(docId, m.id), { headers });
        if (!res.ok) return;
        const url = URL.createObjectURL(await res.blob());
        blobs.set(key, url);
        if (alive) setSrc({ uri: url });
      } catch {
        // keep the placeholder
      }
    })();
    return () => {
      alive = false;
    };
  }, [docId, m.id, key, enabled]);
  return src;
}

function VideoBadge() {
  return (
    <View style={[StyleSheet.absoluteFill, styles.videoBg]}>
      <View style={styles.play}>
        <Play size={18} color="#FFFFFF" fill="#FFFFFF" />
      </View>
    </View>
  );
}

function Tile({ docId, m, onPress }: { docId: string; m: Media; onPress: () => void }) {
  const c = useColors();
  const src = useMediaSource(docId, m, m.kind === 'image');
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={m.kind === 'video' ? 'Play video' : 'Open photo'}
      style={[styles.tile, { backgroundColor: c.inset }]}>
      {m.kind === 'video' ? <VideoBadge /> : src ? <Image source={src} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <ActivityIndicator color={c.textFaint} />}
    </Pressable>
  );
}

/** Stored photos and videos as a grid; tap one to see it full screen. */
export function MediaGrid({ docId, media, onDelete }: { docId: string; media: Media[]; onDelete?: (m: Media) => Promise<void> }) {
  const [open, setOpen] = useState<Media | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const show = async (m: Media) => {
    tap();
    setError(null);
    if (m.kind === 'video' && Platform.OS !== 'web') {
      // phones play videos in their own player
      setBusy(true);
      try {
        await openMedia(docId, m);
      } catch {
        setError('Could not open this video. Check your internet and try again.');
      } finally {
        setBusy(false);
      }
      return;
    }
    setOpen(m);
  };

  return (
    <>
      <View style={styles.grid}>
        {media.map((m) => (
          <Tile key={m.id} docId={docId} m={m} onPress={() => show(m)} />
        ))}
      </View>
      {busy ? <ActivityIndicator style={{ marginTop: space.sm }} /> : null}
      {error ? (
        <AppText variant="caption" style={{ marginTop: space.sm }}>
          {error}
        </AppText>
      ) : null}
      {open ? (
        <Viewer
          docId={docId}
          m={open}
          onClose={() => setOpen(null)}
          onDelete={
            onDelete
              ? async () => {
                  await onDelete(open);
                  setOpen(null);
                }
              : undefined
          }
        />
      ) : null}
    </>
  );
}

function Viewer({ docId, m, onClose, onDelete }: { docId: string; m: Media; onClose: () => void; onDelete?: () => Promise<void> }) {
  const src = useMediaSource(docId, m);
  const [deleting, setDeleting] = useState(false);
  return (
    <Modal visible animationType="fade" transparent={false} onRequestClose={onClose}>
      <View style={styles.viewer}>
        {!src ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : m.kind === 'video' ? (
          createElement('video', { src: src.uri, controls: true, autoPlay: true, playsInline: true, style: { maxWidth: '100%', maxHeight: '100%' } })
        ) : (
          <Image source={src} style={StyleSheet.absoluteFill} resizeMode="contain" />
        )}
        <View style={styles.bar}>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={styles.barBtn} hitSlop={8}>
            <X size={24} color="#FFFFFF" />
          </Pressable>
          {onDelete ? (
            <Pressable
              disabled={deleting}
              onPress={async () => {
                if (Platform.OS === 'web' && !window.confirm('Delete this for good?')) return;
                setDeleting(true);
                try {
                  await onDelete();
                } finally {
                  setDeleting(false);
                }
              }}
              accessibilityRole="button"
              accessibilityLabel="Delete"
              style={styles.barBtn}
              hitSlop={8}>
              {deleting ? <ActivityIndicator color="#FFFFFF" /> : <Trash2 size={22} color="#FFFFFF" />}
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { width: 96, height: 96, borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  videoBg: { backgroundColor: '#1F2A27', alignItems: 'center', justifyContent: 'center' },
  play: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center', justifyContent: 'center' },
  remove: { position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  addBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, height: 44, borderRadius: radius.md, borderWidth: 1 },
  viewer: { flex: 1, backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center' },
  bar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', justifyContent: 'space-between', padding: space.lg, paddingTop: space.xxl },
  barBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
});
