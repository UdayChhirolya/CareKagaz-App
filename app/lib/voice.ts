// Record a spoken question (phone or browser) and turn it into English text.
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { transcribeQuestion } from './api';

export type VoiceState = 'idle' | 'listening' | 'thinking';
const MAX_SECONDS = 30;

export function useVoiceQuestion(onText: (text: string) => void, onError: (message: string) => void) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [state, setState] = useState<VoiceState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopRef = useRef<() => void>(() => {});

  const stop = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setState('thinking');
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) throw new Error('Nothing was recorded. Try again.');
      let text: string;
      if (Platform.OS === 'web') {
        const blob = await (await fetch(uri)).blob();
        text = await transcribeQuestion({ uri, mimeType: blob.type || 'audio/webm', blob });
      } else {
        text = await transcribeQuestion({ uri, mimeType: 'audio/mp4' });
      }
      setState('idle');
      onText(text);
    } catch (e) {
      setState('idle');
      onError(e instanceof Error ? e.message : 'Could not understand that. Please try again.');
    }
  }, [recorder, onText, onError]);
  stopRef.current = stop;

  const start = useCallback(async () => {
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        onError('Allow the microphone to ask by voice.');
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setState('listening');
      timer.current = setTimeout(() => stopRef.current(), MAX_SECONDS * 1000);
    } catch {
      setState('idle');
      onError('The microphone is not available here. Type your question instead.');
    }
  }, [recorder, onError]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return { state, start, stop };
}
