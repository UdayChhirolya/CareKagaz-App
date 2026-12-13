import { Minus, Plus } from '@/components/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Modal, PanResponder, Platform, Pressable, StyleSheet, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';

import { AppText, Button, tap } from '@/components/ui';
import { font, radius, space, useColors } from '@/theme';

/** Part of the photo to keep, as fractions of its width and height. */
export type Crop = { x: number; y: number; w: number; h: number };

const MAX_ZOOM = 4;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const dist = (e: GestureResponderEvent) => {
  const [a, b] = e.nativeEvent.touches;
  return a && b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0;
};

/**
 * Place your photo in the circle before it is saved: drag to move,
 * pinch or use the slider to zoom. Works the same on phone and website.
 */
export function PhotoCropper({
  uri,
  width,
  height,
  busy,
  onCancel,
  onDone,
}: {
  uri: string;
  width: number;
  height: number;
  busy?: boolean;
  onCancel: () => void;
  onDone: (crop: Crop) => void;
}) {
  const c = useColors();
  const win = useWindowDimensions();
  const F = Math.min(win.width - space.xl * 2, 320); // the frame
  const base = F / Math.min(width, height); // the photo just covers the frame at zoom 1

  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 }); // photo centre, from the frame centre
  const state = useRef({ zoom, pos });
  useEffect(() => {
    state.current = { zoom, pos };
  }, [zoom, pos]);

  const fit = (z: number, p: { x: number; y: number }) => {
    const dw = width * base * z;
    const dh = height * base * z;
    return { x: clamp(p.x, -(dw - F) / 2, (dw - F) / 2), y: clamp(p.y, -(dh - F) / 2, (dh - F) / 2) };
  };
  const zoomTo = (z: number) => {
    const nz = clamp(z, 1, MAX_ZOOM);
    setZoom(nz);
    setPos((p) => fit(nz, p));
  };

  const start = useRef({ pos: { x: 0, y: 0 }, zoom: 1, pinch: 0 });
  // Gesture handlers read the latest values from refs when they fire, not during render.
  const pan = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          start.current = { pos: state.current.pos, zoom: state.current.zoom, pinch: dist(e) };
        },
        onPanResponderMove: (e, g) => {
          const d = dist(e);
          if (d && start.current.pinch) {
            const nz = clamp((start.current.zoom * d) / start.current.pinch, 1, MAX_ZOOM);
            setZoom(nz);
            setPos(fit(nz, state.current.pos));
            return;
          }
          if (d && !start.current.pinch) start.current = { ...start.current, pinch: d, zoom: state.current.zoom };
          setPos(fit(state.current.zoom, { x: start.current.pos.x + g.dx, y: start.current.pos.y + g.dy }));
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [F, base, width, height],
  );

  // The zoom slider.
  const TRACK = Math.min(F - 96, 220);
  const trackStart = useRef(0);
  const slider = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          trackStart.current = e.nativeEvent.locationX;
          zoomTo(1 + (clamp(e.nativeEvent.locationX, 0, TRACK) / TRACK) * (MAX_ZOOM - 1));
        },
        onPanResponderMove: (_, g) => zoomTo(1 + (clamp(trackStart.current + g.dx, 0, TRACK) / TRACK) * (MAX_ZOOM - 1)),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [TRACK, F, base],
  );

  const dw = width * base * zoom;
  const dh = height * base * zoom;
  const left = F / 2 + pos.x - dw / 2;
  const top = F / 2 + pos.y - dh / 2;
  const done = () =>
    onDone({ x: clamp(-left / dw, 0, 1), y: clamp(-top / dh, 0, 1), w: clamp(F / dw, 0, 1), h: clamp(F / dh, 0, 1) });

  const wheel =
    Platform.OS === 'web'
      ? { onWheel: (e: { deltaY: number; preventDefault?: () => void }) => zoomTo(state.current.zoom * (e.deltaY < 0 ? 1.08 : 0.93)) }
      : {};
  const ring = 600; // a thick border that shades everything outside the circle
  const knob = ((zoom - 1) / (MAX_ZOOM - 1)) * TRACK;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onCancel}>
      <View style={[styles.backdrop, { backgroundColor: '#0B0D0C' }]}>
        <AppText style={styles.title}>Adjust your photo</AppText>
        <AppText variant="caption" color="rgba(255,255,255,0.65)" style={{ marginTop: space.xs, marginBottom: space.xl }}>
          Drag to move. Pinch or slide to zoom.
        </AppText>

        <View style={{ width: F, height: F, overflow: 'hidden', borderRadius: radius.md }} {...pan.panHandlers} {...wheel}>
          <Image
            source={{ uri }}
            style={{ position: 'absolute', width: dw, height: dh, left, top }}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
            {...(Platform.OS === 'web' ? { draggable: false } : {})}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: -ring,
              top: -ring,
              width: F + ring * 2,
              height: F + ring * 2,
              borderRadius: F / 2 + ring,
              borderWidth: ring,
              borderColor: 'rgba(8,10,9,0.6)',
            }}
          />
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: F / 2, borderWidth: 1.5, borderColor: c.gold }]} />
        </View>

        <View style={styles.zoomRow}>
          <Pressable onPress={() => (tap(), zoomTo(zoom - 0.25))} hitSlop={10} accessibilityRole="button" accessibilityLabel="Zoom out" style={styles.zoomBtn}>
            <Minus size={18} color="#FFFFFF" />
          </Pressable>
          <View
            style={{ width: TRACK, height: 32, justifyContent: 'center' }}
            {...slider.panHandlers}
            accessibilityRole="adjustable"
            accessibilityLabel="Zoom"
            accessibilityValue={{ min: 100, max: MAX_ZOOM * 100, now: Math.round(zoom * 100) }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(e) => zoomTo(zoom + (e.nativeEvent.actionName === 'increment' ? 0.25 : -0.25))}>
            <View pointerEvents="none" style={styles.track}>
              <View style={[styles.trackFill, { width: knob, backgroundColor: c.gold }]} />
            </View>
            <View pointerEvents="none" style={[styles.knob, { left: knob - 10, backgroundColor: '#FFFFFF', borderColor: c.gold }]} />
          </View>
          <Pressable onPress={() => (tap(), zoomTo(zoom + 0.25))} hitSlop={10} accessibilityRole="button" accessibilityLabel="Zoom in" style={styles.zoomBtn}>
            <Plus size={18} color="#FFFFFF" />
          </Pressable>
        </View>

        <View style={[styles.actions, { width: F }]}>
          <View style={{ flex: 1 }}>
            <Button label="Cancel" kind="outline" onPress={onCancel} disabled={busy} style={{ borderColor: 'rgba(255,255,255,0.3)' }} />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="Use photo" onPress={done} loading={busy} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  title: { color: '#FFFFFF', fontFamily: font.semibold, fontSize: 19 },
  zoomRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.xl },
  zoomBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' },
  track: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.22)', overflow: 'hidden' },
  trackFill: { height: 4 },
  knob: { position: 'absolute', width: 20, height: 20, borderRadius: 10, borderWidth: 2 },
  actions: { flexDirection: 'row', gap: space.md, marginTop: space.xxl },
});
