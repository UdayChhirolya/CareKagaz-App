// The app's language: English, Hindi or Hinglish. Kept on this device and with
// your account, and sent with questions so answers and the voice match it.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { current, S, type StringKey } from './strings';
import { supabase } from './supabase';

export type Lang = 'en' | 'hi' | 'hinglish';
export const LANGS: { key: Lang; label: string; sample: string }[] = [
  { key: 'en', label: 'English', sample: 'Your family vault' },
  { key: 'hi', label: 'हिन्दी', sample: 'आपके परिवार की तिजोरी' },
  { key: 'hinglish', label: 'Hinglish', sample: 'Aapke parivaar ki tijori' },
];
const KEY = 'carekagaz.language';
const isLang = (v: unknown): v is Lang => v === 'en' || v === 'hi' || v === 'hinglish';

type Vars = Record<string, string | number>;
export type T = (key: StringKey, vars?: Vars) => string;

function translate(lang: Lang, key: StringKey, vars?: Vars): string {
  const row = S[key];
  let s: string = row[lang] ?? row.en;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: T };
const LangCtx = createContext<Ctx>({ lang: 'en', setLang: () => {}, t: (k, v) => translate('en', k, v) });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('en');

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((v) => isLang(v) && setLangState(v))
      .catch(() => {});
    // A language chosen on another device follows you after sign-in.
    const { data } = supabase.auth.onAuthStateChange((_e, session) => {
      const v = session?.user.user_metadata?.language;
      if (isLang(v)) {
        setLangState(v);
        AsyncStorage.setItem(KEY, v).catch(() => {});
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    AsyncStorage.setItem(KEY, l).catch(() => {});
    supabase.auth.updateUser({ data: { language: l } }).catch(() => {});
  }, []);

  current.lang = lang;
  const value = useMemo<Ctx>(() => ({ lang, setLang, t: (k, v) => translate(lang, k, v) }), [lang, setLang]);
  return <LangCtx.Provider value={value}>{children}</LangCtx.Provider>;
}

export const useT = () => useContext(LangCtx);
