// Half-typed text is kept, so going back by mistake loses nothing.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';

const key = (name: string) => `carekagaz.draft.${name}`;

export async function readDraft(name: string): Promise<string> {
  try {
    return (await AsyncStorage.getItem(key(name))) ?? '';
  } catch {
    return '';
  }
}

export async function clearDraft(name: string) {
  await AsyncStorage.removeItem(key(name)).catch(() => {});
}

/**
 * Like useState for a text field, but the text survives leaving the screen or
 * closing the app. `restore` false skips the saved text (e.g. a question
 * passed in from elsewhere).
 */
export function useDraft(name: string, restore = true): [string, (v: string) => void, () => void] {
  const [text, setText] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touched = useRef(false);

  useEffect(() => {
    if (!restore) return;
    readDraft(name).then((v) => {
      if (v && !touched.current) setText(v);
    });
  }, [name, restore]);

  const set = useCallback(
    (v: string) => {
      touched.current = true;
      setText(v);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        if (v.trim()) AsyncStorage.setItem(key(name), v).catch(() => {});
        else clearDraft(name);
      }, 250);
    },
    [name],
  );

  const clear = useCallback(() => {
    touched.current = true;
    if (timer.current) clearTimeout(timer.current);
    setText('');
    clearDraft(name);
  }, [name]);

  return [text, set, clear];
}
