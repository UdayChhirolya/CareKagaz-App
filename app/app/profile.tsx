import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import {
  Bell,
  CalendarDays,
  Camera,
  Download,
  FileText,
  Fingerprint,
  HardDriveDownload,
  HeartPulse,
  History as HistoryIcon,
  ImageIcon,
  LogOut,
  Monitor,
  Moon,
  Shield,
  Sun,
  Trash2,
  UserPlus,
  KeyRound,
  UsersRound,
  UserRound,
  X,
  type LucideIcon,
  Clock,
} from '@/components/icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, Modal, Platform, Pressable, StyleSheet, Switch, View } from 'react-native';
import { PhotoCropper, type Crop } from '@/components/PhotoCropper';
import { TimeSheet } from '@/components/TimeField';
import { timeText } from '@/lib/reminders';
import { LANGS, useT } from '@/lib/i18n';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Header, Screen } from '@/components/Screen';
import { AppText, Avatar, Banner, Button, done, Group, IconTile, Row, SectionTitle, tap } from '@/components/ui';
import { downloadBackup } from '@/lib/backup';
import { relationLabel } from '@/lib/documents';
import { clearAllHistory } from '@/lib/history';
import { HOME_SECTIONS, useHomePrefs } from '@/lib/homePrefs';
import { useLock } from '@/lib/lock';
import { askNotificationPermission, notificationPermission, notificationsSupported, syncNotifications } from '@/lib/notifications';
import { useAppData, useSelf } from '@/lib/store';
import { elevation, font, radius, space, useColors, useTheme, type ThemeMode } from '@/theme';

const isWeb = Platform.OS === 'web';

export default function Profile() {
  const c = useColors();
  const home = useHomePrefs();
  const app = useAppData();
  const { t, lang, setLang } = useT();
  const { members, documents, session, signOut, online } = app;
  const self = useSelf();
  const lock = useLock();
  const theme = useTheme();
  const [phone, setPhone] = useState<'granted' | 'denied' | 'undetermined' | null>(null);
  const [sheet, setSheet] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const [cropping, setCropping] = useState<{ uri: string; width: number; height: number; mimeType: string; file: Blob | null } | null>(null);
  const [cropBusy, setCropBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (notificationsSupported) notificationPermission().then(setPhone);
  }, []);

  async function turnOnPhone() {
    if (phone === 'denied') return Linking.openSettings();
    const ok = await askNotificationPermission();
    setPhone(ok ? 'granted' : 'denied');
    if (ok) syncNotifications(documents, members);
  }

  async function photoAction(fn: () => Promise<void>) {
    setSheet(false);
    setPhotoBusy(true);
    setError(null);
    try {
      await fn();
      done();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change your photo. Please try again.');
    } finally {
      setPhotoBusy(false);
    }
  }

  async function pick(camera: boolean) {
    if (camera && !isWeb) {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return setSheet(false);
    }
    // Our own cropper follows, the same on phone and website.
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: false, quality: 0.9 };
    const r = camera
      ? await ImagePicker.launchCameraAsync({ ...opts, cameraType: ImagePicker.CameraType.front })
      : await ImagePicker.launchImageLibraryAsync(opts);
    if (r.canceled) return setSheet(false);
    const a = r.assets[0];
    setSheet(false);
    let { width, height } = a;
    if (!width || !height) {
      ({ width, height } = await new Promise<{ width: number; height: number }>((ok) =>
        Image.getSize(a.uri, (w, h) => ok({ width: w, height: h }), () => ok({ width: 1, height: 1 })),
      ));
    }
    setCropping({ uri: a.uri, width, height, mimeType: a.mimeType ?? 'image/jpeg', file: a.file ?? null });
  }

  async function useCrop(crop: Crop) {
    if (!cropping) return;
    const p = cropping;
    setCropBusy(true);
    await photoAction(() => app.setOwnPhoto({ uri: p.uri, mimeType: p.mimeType, file: p.file, crop }));
    setCropBusy(false);
    setCropping(null);
  }

  async function backup() {
    tap();
    setBackupBusy(true);
    setError(null);
    setNote(null);
    try {
      await downloadBackup();
      done();
      setNote(isWeb ? 'Your backup is downloading.' : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not make the backup. Please try again.');
    } finally {
      setBackupBusy(false);
    }
  }

  async function clearHistoryNow() {
    const sure = isWeb
      ? window.confirm('Clear all history?\n\nEvery question and answer, and the list of opened documents, will be cleared. Your documents stay safe.')
      : await new Promise<boolean>((resolve) =>
          Alert.alert('Clear all history?', 'Every question and answer, and the list of opened documents, will be cleared. Your documents stay safe.', [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Clear all', style: 'destructive', onPress: () => resolve(true) },
          ]),
        );
    if (!sure) return;
    setError(null);
    try {
      await clearAllHistory();
      done();
      setNote('History cleared.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not clear history. Please try again.');
    }
  }

  const name = self?.name ?? session?.user.user_metadata?.full_name ?? 'You';
  const showGoogle = !!app.googlePhoto && (app.hasOwnPhoto || app.photoOff);

  return (
    <Screen>
      <Header title="" back />

      {/* You */}
      <View style={styles.me}>
        <Pressable
          onPress={() => {
            tap();
            setSheet(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="Change profile photo"
          style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
          <Avatar name={name} seed={self?.id} size={96} uri={app.photo} ring={c.accent} />
          <View style={[styles.badge, { backgroundColor: c.primary, borderColor: c.bg }]}>
            {photoBusy ? <ActivityIndicator size="small" color={c.onPrimary} /> : <Camera size={15} color={c.onPrimary} strokeWidth={2.2} />}
          </View>
        </Pressable>
        <AppText variant="title" style={{ marginTop: space.lg, textAlign: 'center' }}>
          {name}
        </AppText>
        {session?.user.email ? (
          <AppText color={c.textMuted} style={{ marginTop: 2, textAlign: 'center' }}>
            {session.user.email}
          </AppText>
        ) : null}
        <View style={[styles.stats, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 1)]}>
          <Stat value={documents.length} label={documents.length === 1 ? t('pro.documentOne') : t('pro.documents')} />
          <View style={[styles.divider, { backgroundColor: c.border }]} />
          <Stat value={members.length} label={members.length === 1 ? t('pro.person') : t('pro.people')} />
          <View style={[styles.divider, { backgroundColor: c.border }]} />
          <Stat value={documents.filter((d) => d.reminders?.length).length} label={t('pro.reminders')} />
        </View>
      </View>

      {error ? (
        <View style={{ marginTop: space.lg }}>
          <Banner text={error} />
        </View>
      ) : null}
      {note ? (
        <View style={{ marginTop: space.lg }}>
          <Banner text={note} tone="success" />
        </View>
      ) : null}

      <SectionTitle title={t('pro.family')} style={{ marginTop: space.xxxl }} />
      <Group>
        {members.map((m) => {
          const count = documents.filter((d) => d.member_id === m.id).length;
          return (
            <Row
              key={m.id}
              onPress={() => router.push(`/member/${m.id}`)}
              leading={<Avatar name={m.name} seed={m.id} size={44} uri={m.relation === 'self' ? app.photo : null} />}
              title={m.relation === 'self' ? t('pro.you', { name: m.name }) : m.name}
              subtitle={`${relationLabel[m.relation]} · ${count === 1 ? '1 document' : `${count} documents`}`}
            />
          );
        })}
      </Group>
      <Button label={t('pro.addMember')} icon={UserPlus} kind="tonal" onPress={() => router.push('/member/new')} style={{ marginTop: space.lg }} />
      <Group style={{ marginTop: space.lg }}>
        <Row
          leading={<IconTile icon={UsersRound} tone="gold" size={40} />}
          title="Family access"
          subtitle="Share your documents with your wife, son or anyone you trust"
          onPress={() => router.push('/access' as never)}
        />
      </Group>

      <SectionTitle title={t('pro.yourDocs')} style={{ marginTop: space.xxxl }} />
      <Group>
        {!isWeb ? (
          <Row
            leading={<IconTile icon={HardDriveDownload} tone="primary" size={40} />}
            title={t('pro.keep')}
            subtitle={app.keepAll ? t('pro.keepAll') : t('pro.keepPinned')}
            trailing={
              <Switch
                value={app.keepAll}
                onValueChange={(v) => {
                  tap();
                  app.setKeepAll(v);
                }}
                trackColor={{ true: c.primary, false: c.border }}
                thumbColor="#FFFFFF"
                accessibilityLabel="Keep every document on this phone"
              />
            }
          />
        ) : null}
        <Row
          leading={<IconTile icon={Download} tone="gold" size={40} />}
          title={t('pro.download')}
          subtitle={backupBusy ? t('pro.packing') : online ? t('pro.downloadSub') : t('common.needsInternet')}
          onPress={backupBusy || !online ? undefined : backup}
          trailing={backupBusy ? <ActivityIndicator color={c.primary} /> : undefined}
          chevron={!backupBusy && online}
        />
        <Row
          leading={<IconTile icon={Trash2} size={40} />}
          title={t('pro.deleted')}
          subtitle={t('pro.deletedSub')}
          onPress={() => router.push('/trash')}
        />
      </Group>

      <SectionTitle title={t('pro.history')} style={{ marginTop: space.xxxl }} />
      <Group>
        <Row
          leading={<IconTile icon={HistoryIcon} tone="primary" size={40} />}
          title={t('pro.yourHistory')}
          subtitle={t('pro.yourHistorySub')}
          onPress={() => router.push('/history')}
        />
        <Row
          leading={<IconTile icon={Trash2} tone="danger" size={40} />}
          title={t('pro.clearHistory')}
          titleColor={c.danger}
          subtitle={online ? t('pro.clearHistorySub') : t('common.needsInternet')}
          onPress={online ? clearHistoryNow : undefined}
          chevron={false}
        />
      </Group>

      <SectionTitle title={t('pro.reminderSection')} style={{ marginTop: space.xxxl }} />
      <Group>
        <Row
          leading={<IconTile icon={Clock} tone="gold" size={40} />}
          title={t('pro.reminderTime')}
          subtitle={t('pro.reminderTimeSub')}
          trailing={
            <AppText variant="label" color={c.primary} style={{ fontFamily: font.semibold }}>
              {timeText(app.reminderTime)}
            </AppText>
          }
          onPress={() => {
            tap();
            setTimeOpen(true);
          }}
        />
      </Group>
      {timeOpen ? (
        <TimeSheet
          title={t('pro.reminderTime')}
          value={app.reminderTime}
          onClose={() => setTimeOpen(false)}
          onDone={async (t) => {
            setTimeOpen(false);
            try {
              await app.setReminderTime(t);
              done();
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Could not save the time. Please try again.');
            }
          }}
        />
      ) : null}

      {!isWeb ? (
        <>
          <SectionTitle title={t('pro.security')} style={{ marginTop: space.xxxl }} />
          <Group>
            <Row
              leading={<IconTile icon={Fingerprint} tone="primary" size={40} />}
              title={t('pro.appLock')}
              subtitle={lock.supported ? t('pro.appLockOn') : t('pro.appLockNo')}
              trailing={
                <Switch
                  value={lock.enabled}
                  disabled={!lock.supported}
                  onValueChange={(v) => {
                    tap();
                    lock.setEnabled(v);
                  }}
                  trackColor={{ true: c.primary, false: c.border }}
                  thumbColor="#FFFFFF"
                  accessibilityLabel="App lock"
                />
              }
            />
            <Row
              leading={<IconTile icon={Bell} tone="primary" size={40} />}
              title={t('pro.notifications')}
              subtitle={phone === 'granted' ? t('pro.notifOn') : phone === 'denied' ? t('pro.notifDenied') : t('pro.notifOff')}
              onPress={phone === 'granted' ? undefined : turnOnPhone}
              chevron={phone !== 'granted'}
            />
          </Group>
        </>
      ) : (
        <>
          <SectionTitle title={t('pro.security')} style={{ marginTop: space.xxxl }} />
          <Group>
            <Row
              leading={<IconTile icon={KeyRound} tone="primary" size={40} />}
              title="Security PIN"
              subtitle="Asked each time you open CareKagaz on the web. Tap to change."
              onPress={() => router.push('/pin' as never)}
            />
          </Group>
        </>
      )}

      <SectionTitle title={t('pro.language')} style={{ marginTop: space.xxxl }} />
      <View style={[styles.segment, { backgroundColor: c.inset }]} accessibilityRole="radiogroup" accessibilityLabel={t('pro.languageSub')}>
        {LANGS.map((l) => {
          const on = lang === l.key;
          return (
            <Pressable
              key={l.key}
              onPress={() => {
                tap();
                setLang(l.key);
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={[styles.segItem, on && [{ backgroundColor: c.surface }, styles.segOn]]}>
              <AppText variant="label" color={on ? c.text : c.textMuted} style={on ? { fontFamily: font.semibold } : undefined}>
                {l.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
      <AppText variant="caption" color={c.textFaint} style={{ marginTop: space.sm }}>
        {t('pro.languageSub')}
      </AppText>

      <SectionTitle title={t('pro.appearance')} style={{ marginTop: space.xxxl }} />
      <View style={[styles.segment, { backgroundColor: c.inset }]}>
        {(
          [
            ['system', t('pro.system'), Monitor],
            ['light', t('pro.light'), Sun],
            ['dark', t('pro.dark'), Moon],
          ] as const
        ).map(([key, label, Icon]) => {
          const on = theme.mode === key;
          return (
            <Pressable
              key={key}
              onPress={() => {
                tap();
                theme.setMode(key as ThemeMode);
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={[styles.segItem, on && [{ backgroundColor: c.surface }, styles.segOn]]}>
              <Icon size={18} color={on ? c.primary : c.textMuted} />
              <AppText variant="label" color={on ? c.text : c.textMuted} style={on ? { fontFamily: font.semibold } : undefined}>
                {label}
              </AppText>
            </Pressable>
          );
        })}
      </View>

      <SectionTitle title={t('pro.homeScreen')} style={{ marginTop: space.xxxl }} />
      <AppText variant="caption" color={c.textMuted} style={{ marginBottom: space.sm }}>
        {t('pro.homeScreenSub')}
      </AppText>
      <Group>
        {HOME_SECTIONS.map((sec) => (
          <Row
            key={sec}
            title={t(`pro.home.${sec}` as never)}
            trailing={
              <Switch
                value={home.shows(sec)}
                onValueChange={(v) => {
                  tap();
                  home.setShown(sec, v);
                }}
                trackColor={{ true: c.primary, false: c.border }}
                thumbColor="#FFFFFF"
                accessibilityLabel={`Show ${sec} on Home`}
              />
            }
          />
        ))}
      </Group>

      <SectionTitle title={t('pro.tools')} style={{ marginTop: space.xxxl }} />
      <Group>
        <Row leading={<IconTile icon={HeartPulse} tone="danger" size={40} />} title={t('pro.emergency')} subtitle={t('pro.emergencySub')} onPress={() => router.push('/emergency')} />
        <Row leading={<IconTile icon={CalendarDays} tone="gold" size={40} />} title={t('pro.timeline')} subtitle={t('pro.timelineSub')} onPress={() => router.push('/timeline')} />
      </Group>

      <SectionTitle title={t('pro.about')} style={{ marginTop: space.xxxl }} />
      <Group>
        <Row leading={<IconTile icon={Shield} size={40} />} title={t('pro.privacy')} onPress={() => router.push('/privacy')} />
        <Row leading={<IconTile icon={FileText} size={40} />} title={t('pro.terms')} onPress={() => router.push('/terms')} />
      </Group>

      <Button
        label={t('pro.signOut')}
        icon={LogOut}
        kind="danger"
        style={{ marginTop: space.xxxl }}
        onPress={async () => {
          if (isWeb && !window.confirm('Sign out of CareKagaz?')) return;
          await signOut();
        }}
      />
      <Button label="Delete my account" kind="ghost" onPress={() => router.push('/delete-account' as never)} style={{ marginTop: space.sm }} />
      <View style={{ alignItems: 'center', marginTop: space.lg }}>
        <AppText variant="caption" color={c.textFaint}>
          {t('pro.footer')}
        </AppText>
      </View>

      {cropping ? (
        <PhotoCropper
          uri={cropping.uri}
          width={cropping.width}
          height={cropping.height}
          busy={cropBusy}
          onCancel={() => setCropping(null)}
          onDone={useCrop}
        />
      ) : null}

      <PhotoSheet
        open={sheet}
        onClose={() => setSheet(false)}
        options={[
          { icon: ImageIcon, label: isWeb ? t('pro.choosePhoto') : t('pro.gallery'), onPress: () => pick(false) },
          ...(!isWeb ? [{ icon: Camera, label: t('pro.takePhoto'), onPress: () => pick(true) }] : []),
          ...(showGoogle ? [{ icon: UserRound, label: t('pro.googlePhoto'), onPress: () => photoAction(app.switchToGooglePhoto) }] : []),
          ...(app.photo ? [{ icon: X, label: t('pro.removePhoto'), danger: true, onPress: () => photoAction(app.hidePhoto) }] : []),
        ]}
      />
    </Screen>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  const c = useColors();
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <AppText variant="title" tabular>
        {value}
      </AppText>
      <AppText variant="caption" color={c.textMuted}>
        {label}
      </AppText>
    </View>
  );
}

type SheetOption = { icon: LucideIcon; label: string; onPress: () => void; danger?: boolean };

/** A simple bottom sheet of choices. */
function PhotoSheet({ open, onClose, options }: { open: boolean; onClose: () => void; options: SheetOption[] }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { backgroundColor: c.surface, paddingBottom: Math.max(insets.bottom, space.lg) }]}>
        <View style={[styles.grabber, { backgroundColor: c.border }]} />
        <AppText variant="heading" style={{ paddingHorizontal: space.xl, marginBottom: space.sm }}>
          Profile photo
        </AppText>
        {options.map((o) => (
          <Pressable
            key={o.label}
            onPress={o.onPress}
            accessibilityRole="button"
            style={({ pressed }) => [styles.option, pressed && { backgroundColor: c.inset }]}>
            <o.icon size={21} color={o.danger ? c.danger : c.text} />
            <AppText variant="bodyStrong" color={o.danger ? c.danger : c.text}>
              {o.label}
            </AppText>
          </Pressable>
        ))}
        <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [styles.option, { justifyContent: 'center' }, pressed && { backgroundColor: c.inset }]}>
          <AppText variant="bodyStrong" color={c.textMuted}>
            Cancel
          </AppText>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  me: { alignItems: 'center', marginTop: -space.lg },
  badge: {
    position: 'absolute',
    right: 0,
    bottom: 2,
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    marginTop: space.xl,
    paddingVertical: space.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  divider: { width: StyleSheet.hairlineWidth, height: 32 },
  segment: { flexDirection: 'row', padding: 4, borderRadius: radius.md, gap: 4 },
  segItem: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, height: 44, borderRadius: radius.md - 4 },
  segOn: { boxShadow: '0px 1px 4px rgba(0,0,0,0.08)' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.42)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: space.md,
  },
  grabber: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: space.lg },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.lg, minHeight: 56, paddingHorizontal: space.xl },
});
