import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';

import { API_URL, isOffline, listDocuments, listMembers, removePhoto, uploadPhoto, type DocumentSummary, type Member, type PhotoCrop, type PickedFile } from './api';
import { forgetFiles, keepOffline, offlineSupported } from './files';
import { syncNotifications } from './notifications';
import { updateWidget } from './widget';
import { forgetDocumentCache } from './docCache';
import { forgetUserFolders } from './userFolders';
import { clearOffline, savePinnedList } from './offline';
import { addToOutbox, clearOutbox, flushOutbox, listOutbox, outboxSupported } from './outbox';
import { clearPhoto, localPhoto, syncPhoto } from './photo';
import { DEFAULT_TIME, isTime } from './reminders';
import { setVault, useVault, type SharedVault } from './vault';
import { checkStillSignedIn, endOtherSessions, markUserSignOut, noteUnexpectedSignOut, supabase } from './supabase';
import { startUsagePings } from './usage';

type Load = 'idle' | 'loading' | 'ready' | 'error';

// The free server sleeps when idle. Knock as soon as the app opens so it is
// awake by the time sign-in has been checked.
fetch(`${API_URL}/health`).catch(() => {});

// Last list of people and documents, so the app opens instantly and refreshes
// in the background.
const cacheKey = (user: string) => `carekagaz.cache.${user}`;

// Who was signed in on this device last. If anyone else (or no one) is signed
// in at start-up, everything the last person left here is wiped first.
const LAST_USER = 'carekagaz.lastUser';
// Settings of the device itself, kept across sign-outs. Everything else under
// carekagaz.* (saved lists, opened documents, question history, drafts, ...)
// belongs to the person signed in and is removed when they leave.
const DEVICE_KEYS = new Set([
  LAST_USER,
  'carekagaz.language',
  'carekagaz.appLock',
  'carekagaz.homePrefs.v1',
  'carekagaz.keepAll',
  'carekagaz.signedOutElsewhere',
  'carekagaz.pinReset',
]);

/** Every account record kept on this device, and every kept file. */
async function forgetDevice() {
  const keys = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
  await AsyncStorage.multiRemove(keys.filter((k) => k.startsWith('carekagaz.') && !DEVICE_KEYS.has(k))).catch(() => {});
  await forgetFiles();
}

/** Leave nothing of this family behind: reminders, widget, waiting uploads, photo, saved data, files. */
async function wipeDevice(user: string | null) {
  await Promise.all([
    syncNotifications([], []).catch(() => {}),
    updateWidget(null, []).catch(() => {}),
    clearOffline().catch(() => {}),
    clearOutbox().catch(() => {}),
    user ? clearPhoto(user).catch(() => {}) : Promise.resolve(),
  ]);
  forgetDocumentCache();
  forgetUserFolders();
  await forgetDevice();
}
type Cache = { members: Member[]; documents: DocumentSummary[] };
async function readCache(user: string): Promise<Cache | null> {
  try {
    const raw = await AsyncStorage.getItem(cacheKey(user));
    const c = raw ? (JSON.parse(raw) as Cache) : null;
    return c && c.members?.length ? c : null;
  } catch {
    return null;
  }
}

type AppData = {
  /** undefined while we still check for a saved sign-in */
  session: Session | null | undefined;
  members: Member[];
  documents: DocumentSummary[];
  membersState: Load;
  documentsState: Load;
  error: string | null;
  refresh: () => Promise<void>;
  refreshDocuments: () => Promise<void>;
  setMembers: (m: Member[]) => void;
  memberById: (id: string) => Member | undefined;
  signOut: () => Promise<void>;
  /** false once a request fails for want of internet; true again when it's back */
  online: boolean;
  /** the photo to show for you: the one you uploaded, else your Google photo */
  photo: string | null;
  /** your Google account photo, if it has one */
  googlePhoto: string | null;
  /** you uploaded your own photo */
  hasOwnPhoto: boolean;
  /** you chose to show no photo at all */
  photoOff: boolean;
  /** the time new reminders start with ("HH:MM"); kept with your account */
  reminderTime: string;
  setReminderTime: (hhmm: string) => Promise<void>;
  setOwnPhoto: (p: { uri: string; mimeType: string; file?: Blob | null; crop?: PhotoCrop }) => Promise<void>;
  switchToGooglePhoto: () => Promise<void>;
  hidePhoto: () => Promise<void>;
  /** phone: keep every document's file on the phone (else only pinned ones) */
  keepAll: boolean;
  setKeepAll: (on: boolean) => void;
  /** documents added with no internet, waiting to be filed */
  waiting: number;
  queueUpload: (files: PickedFile[]) => Promise<void>;
  /** a family member's vault you are looking at, or null for your own */
  vault: SharedVault | null;
  openVault: (v: SharedVault | null) => void;
};

const KEEP_ALL = 'carekagaz.keepAll';

const Ctx = createContext<AppData | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [members, setMembers] = useState<Member[]>([]);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [membersState, setMembersState] = useState<Load>('idle');
  const [documentsState, setDocumentsState] = useState<Load>('idle');
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  // Your uploaded photo, tagged with whose it is so another account never sees it.
  const [own, setOwn] = useState<{ uid: string; uri: string | null } | null>(null);
  const [keepAll, setKeepAllState] = useState(offlineSupported);
  const [waiting, setWaiting] = useState(0);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'SIGNED_OUT') noteUnexpectedSignOut();
      setSession(s);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;
  const vault = useVault();
  // The saved copy is kept per vault, so switching never mixes two families.
  const cacheId = userId ? (vault ? `${userId}.${vault.owner_id}` : userId) : undefined;

  // One sign-in at a time: a new sign-in ends the others, and this device
  // checks every minute (and when it comes back to the front) that it is
  // still the one signed in.
  useEffect(() => {
    if (!userId) return;
    endOtherSessions();
    const check = () => {
      checkStillSignedIn().catch(() => {});
    };
    const t = setInterval(check, 60_000);
    const sub = AppState.addEventListener('change', (st) => st === 'active' && check());
    const onVisible = () => document.visibilityState === 'visible' && check();
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(t);
      sub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);

  // Time in app, for the owner's usage numbers (no content is sent).
  useEffect(() => {
    if (!userId) return;
    return startUsagePings();
  }, [userId]);

  // Signed out (by hand, from elsewhere, or found signed out when the app
  // starts) or a different person signed in: leave nothing of the last family
  // behind. Saved data is only read once this check is done for this account.
  const known = session !== undefined;
  const [deviceFor, setDeviceFor] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!known) return;
    let live = true;
    (async () => {
      const last = await AsyncStorage.getItem(LAST_USER).catch(() => null);
      if (!userId || (last && last !== userId)) await wipeDevice(last);
      if (userId) await AsyncStorage.setItem(LAST_USER, userId).catch(() => {});
      else await AsyncStorage.removeItem(LAST_USER).catch(() => {});
      if (live) setDeviceFor(userId ?? null);
    })();
    return () => {
      live = false;
    };
  }, [known, userId]);
  const deviceReady = !!userId && deviceFor === userId;
  const meta = (session?.user.user_metadata ?? {}) as Record<string, unknown>;
  const googlePhoto = typeof meta.avatar_url === 'string' ? meta.avatar_url : typeof meta.picture === 'string' ? meta.picture : null;
  const photoOff = meta.photo_off === true;
  const reminderTime = isTime(meta.reminder_time) ? meta.reminder_time : DEFAULT_TIME;

  /** Note whether a failure was "no internet", so screens can say so plainly. */
  const noteFailure = useCallback((e: unknown) => {
    if (isOffline(e)) setOnline(false);
  }, []);

  const refreshDocuments = useCallback(async () => {
    setDocumentsState((s) => (s === 'ready' ? s : 'loading'));
    try {
      setDocuments(await listDocuments());
      setDocumentsState('ready');
      setError(null);
      setOnline(true);
    } catch (e) {
      noteFailure(e);
      // Showing the saved list beats an error screen; the banner still says why.
      setDocumentsState((s) => (s === 'ready' ? s : 'error'));
      setError(e instanceof Error ? e.message : 'Could not load your documents.');
    }
  }, [noteFailure]);

  const refresh = useCallback(async () => {
    setMembersState((s) => (s === 'ready' ? s : 'loading'));
    try {
      const [m] = await Promise.all([listMembers(), refreshDocuments()]);
      setMembers(m);
      setMembersState('ready');
    } catch (e) {
      noteFailure(e);
      setMembersState((s) => (s === 'ready' ? s : 'error'));
      setError(e instanceof Error ? e.message : 'Could not load your family.');
    }
  }, [refreshDocuments, noteFailure]);

  useEffect(() => {
    if (userId && cacheId && deviceReady) {
      let live = true;
      readCache(cacheId).then((c) => {
        if (!live) return;
        if (c) {
          setMembers(c.members);
          setDocuments(c.documents);
          setMembersState('ready');
          setDocumentsState('ready');
        }
        refresh();
      });
      return () => {
        live = false;
      };
    } else {
      setMembers([]);
      setDocuments([]);
      setMembersState('idle');
      setDocumentsState('idle');
    }
  }, [userId, cacheId, deviceReady, refresh]);

  useEffect(() => {
    if (cacheId && membersState === 'ready' && documentsState === 'ready' && members.length) {
      AsyncStorage.setItem(cacheKey(cacheId), JSON.stringify({ members, documents })).catch(() => {});
    }
  }, [cacheId, members, documents, membersState, documentsState]);

  // ----- with no internet -----
  // While offline, knock every 15 seconds (and whenever the app comes back to
  // the front); the moment the server answers, refresh everything.
  useEffect(() => {
    if (online || !userId) return;
    const knock = () =>
      fetch(`${API_URL}/health`)
        .then((r) => {
          if (r.ok) refresh();
        })
        .catch(() => {});
    const t = setInterval(knock, 15000);
    const sub = AppState.addEventListener('change', (st) => st === 'active' && knock());
    const onWeb = () => knock();
    if (Platform.OS === 'web' && typeof window !== 'undefined') window.addEventListener('online', onWeb);
    return () => {
      clearInterval(t);
      sub.remove();
      if (Platform.OS === 'web' && typeof window !== 'undefined') window.removeEventListener('online', onWeb);
    };
  }, [online, userId, refresh]);

  // Documents added offline are filed once the internet is back.
  const membersRef = useRef(members);
  useEffect(() => {
    membersRef.current = members;
  }, [members]);
  const flush = useCallback(async () => {
    if (!outboxSupported || !userId || !membersRef.current.length) return;
    const before = (await listOutbox()).length;
    if (!before) return setWaiting(0);
    const r = await flushOutbox(userId, membersRef.current);
    setWaiting(r.left);
    if (r.saved) refreshDocuments();
  }, [userId, refreshDocuments]);
  useEffect(() => {
    if (userId && deviceReady) listOutbox().then((l) => setWaiting(l.filter((q) => q.owner === userId).length));
  }, [userId, deviceReady]);
  useEffect(() => {
    if (!(online && membersState === 'ready' && userId && deviceReady)) return;
    const t = setTimeout(flush, 0);
    return () => clearTimeout(t);
  }, [online, membersState, userId, deviceReady, flush]);

  const queueUpload = useCallback(
    async (files: PickedFile[]) => {
      if (!userId) return;
      await addToOutbox(userId, files);
      setWaiting((await listOutbox()).filter((q) => q.owner === userId).length);
    },
    [userId],
  );

  // Files on the phone: every document (default), or only pinned ones.
  useEffect(() => {
    AsyncStorage.getItem(KEEP_ALL)
      .then((v) => v !== null && setKeepAllState(offlineSupported && v === '1'))
      .catch(() => {});
  }, []);
  const keepKey = documents.map((d) => d.id + (d.pinned ? '*' : '')).join(',');
  useEffect(() => {
    if (documentsState !== 'ready' || !online || !userId || vault) return; // only your own on this phone
    const pinned = documents.filter((d) => d.pinned);
    savePinnedList(keepAll ? documents : pinned);
    keepOffline(keepAll ? documents : pinned);
  }, [documentsState, keepKey, keepAll, online, userId]); // eslint-disable-line react-hooks/exhaustive-deps
  const setKeepAll = useCallback((on: boolean) => {
    setKeepAllState(on);
    AsyncStorage.setItem(KEEP_ALL, on ? '1' : '0').catch(() => {});
  }, []);

  // ----- profile photo -----
  const ownPhoto = own && own.uid === userId ? own.uri : null;
  const setOwnPhotoUri = useCallback((uri: string | null) => userId && setOwn({ uid: userId, uri }), [userId]);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    localPhoto(userId).then((p) => live && setOwn({ uid: userId, uri: p }));
    syncPhoto(userId)
      .then((p) => live && setOwn({ uid: userId, uri: p }))
      .catch(() => {}); // offline: keep the saved copy
    return () => {
      live = false;
    };
  }, [userId]);

  const setPhotoOff = useCallback(async (off: boolean) => {
    if (photoOff === off) return;
    const { error: e } = await supabase.auth.updateUser({ data: { photo_off: off } });
    if (e) throw e;
    setSession((await supabase.auth.getSession()).data.session);
  }, [photoOff]);

  const setReminderTime = useCallback(async (hhmm: string) => {
    const { error: e } = await supabase.auth.updateUser({ data: { reminder_time: hhmm } });
    if (e) throw e;
    setSession((await supabase.auth.getSession()).data.session);
  }, []);

  const setOwnPhoto = useCallback(
    async (p: { uri: string; mimeType: string; file?: Blob | null; crop?: PhotoCrop }) => {
      if (!userId) return;
      await uploadPhoto(p);
      setOwnPhotoUri(await syncPhoto(userId).catch(() => p.uri));
      await setPhotoOff(false).catch(() => {});
    },
    [userId, setPhotoOff, setOwnPhotoUri],
  );
  const switchToGooglePhoto = useCallback(async () => {
    if (!userId) return;
    if (ownPhoto) await removePhoto();
    await clearPhoto(userId);
    setOwnPhotoUri(null);
    await setPhotoOff(false);
  }, [userId, ownPhoto, setPhotoOff, setOwnPhotoUri]);
  const hidePhoto = useCallback(async () => {
    if (!userId) return;
    if (ownPhoto) await removePhoto();
    await clearPhoto(userId);
    setOwnPhotoUri(null);
    await setPhotoOff(true);
  }, [userId, ownPhoto, setPhotoOff, setOwnPhotoUri]);

  const photo = photoOff ? null : (ownPhoto ?? googlePhoto);

  const value = useMemo<AppData>(
    () => ({
      session,
      members,
      documents,
      membersState,
      documentsState,
      error,
      refresh,
      refreshDocuments,
      setMembers,
      memberById: (id) => members.find((m) => m.id === id),
      online,
      photo,
      googlePhoto,
      hasOwnPhoto: !!ownPhoto,
      photoOff,
      reminderTime,
      setReminderTime,
      setOwnPhoto,
      switchToGooglePhoto,
      hidePhoto,
      keepAll,
      setKeepAll,
      waiting,
      queueUpload,
      vault,
      openVault: (v) => {
        // Clear the old vault's lists first, so nothing of one family shows in the other.
        setMembers([]);
        setDocuments([]);
        setMembersState('loading');
        setDocumentsState('loading');
        setVault(v);
      },
      signOut: async () => {
        setVault(null);
        markUserSignOut(true);
        // Don't leave anything of this family on a shared phone or computer.
        await wipeDevice(userId ?? null);
        await AsyncStorage.removeItem(LAST_USER).catch(() => {});
        await supabase.auth.signOut();
        markUserSignOut(false);
      },
    }),
    [
      session,
      userId,
      vault,
      members,
      documents,
      membersState,
      documentsState,
      error,
      refresh,
      refreshDocuments,
      online,
      photo,
      googlePhoto,
      ownPhoto,
      photoOff,
      reminderTime,
      setReminderTime,
      setOwnPhoto,
      switchToGooglePhoto,
      hidePhoto,
      keepAll,
      setKeepAll,
      waiting,
      queueUpload,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppData(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppData outside AppDataProvider');
  return v;
}

/** The signed-in person's own profile ("self"), if set up. */
export function useSelf(): Member | undefined {
  const { members } = useAppData();
  return members.find((m) => m.relation === 'self') ?? members[0];
}
