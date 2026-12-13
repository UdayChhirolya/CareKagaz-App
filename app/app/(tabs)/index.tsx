import { router, useFocusEffect } from 'expo-router';
import { Bell, BellRing, CalendarCheck2, CalendarDays, ChevronRight, CloudUpload, History, Mic, NotebookPen, Search, Send, ShieldCheck, Star, Upload, WifiOff, type LucideIcon } from '@/components/icons';
import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { DateBlock, DocThumb } from '@/components/paper';
import { ScoreRing } from '@/components/ScoreRing';
import { VaultBar } from '@/components/VaultBar';
import { Screen } from '@/components/Screen';
import { AppText, Avatar, Banner, bump, Group, Hero, Row, SectionTitle, tap } from '@/components/ui';
import type { DocumentSummary } from '@/lib/api';
import { offlineSupported } from '@/lib/files';
import { loadPinnedList } from '@/lib/offline';
import { vaultCheck } from '@/lib/checkup';
import { useHomePrefs } from '@/lib/homePrefs';
import { comingUp, formatDate, memberLabel } from '@/lib/documents';
import { readDraft } from '@/lib/drafts';
import { useT, type T } from '@/lib/i18n';
import { useAppData, useSelf } from '@/lib/store';
import { elevation, font, radius, space, useColors } from '@/theme';

const mark = require('@/assets/images/logo-mark.png');

function greeting(t: T) {
  const h = new Date().getHours();
  return t(h < 12 ? 'home.morning' : h < 17 ? 'home.afternoon' : 'home.evening');
}


/** Home: who you are, one way to add, one way to ask, and your categories. */
export default function Home() {
  const c = useColors();
  const { documents, members, documentsState, error, refresh, memberById, online, photo, waiting, vault, session } = useAppData();
  const self = useSelf();
  const { t } = useT();
  const [pulling, setPulling] = useState(false);
  // In a shared vault, greet the person using the app, not the vault's owner.
  const signedInName = String(session?.user.user_metadata?.full_name ?? session?.user.user_metadata?.name ?? '');
  const first = (vault ? signedInName.split(' ')[0] : self?.name.split(' ')[0]) || 'there';

  const empty = documentsState === 'ready' && documents.length === 0;
  const recent = documents.slice(0, 3);
  // The next few things that end, so nothing slips by.
  const soon = comingUp(documents).filter((d) => d.days >= 0).slice(0, 3);
  const pinned = documents.filter((d) => d.pinned);
  const home = useHomePrefs();
  const check = vaultCheck(documents, members, t, home.skipped);
  // A question typed halfway and left: show it in the Ask bar.
  const [draft, setDraft] = useState('');
  useFocusEffect(
    useCallback(() => {
      readDraft('ask').then(setDraft);
    }, []),
  );

  // With no saved list at all, show what is kept on the phone.
  const [offlinePinned, setOfflinePinned] = useState<DocumentSummary[]>([]);
  useEffect(() => {
    if (documentsState === 'error' && offlineSupported) loadPinnedList().then(setOfflinePinned);
  }, [documentsState]);

  async function onRefresh() {
    setPulling(true);
    await refresh();
    setPulling(false);
    bump();
  }

  const ask = (voice?: boolean) => {
    tap();
    router.push({ pathname: '/ask', params: voice ? { voice: '1' } : {} });
  };

  return (
    <Screen onRefresh={onRefresh} refreshing={pulling}>
      {/* Brand bar */}
      <View style={styles.brand}>
        <Image source={mark} style={styles.mark} accessibilityIgnoresInvertColors />
        <AppText style={[styles.word, { color: c.text }]}>
          Care<AppText style={[styles.word, { color: c.gold }]}>Kagaz</AppText>
        </AppText>
        <View style={{ flex: 1 }} />
        {self ? (
          <Pressable onPress={() => router.push('/profile')} accessibilityRole="button" accessibilityLabel="Profile and settings" hitSlop={8}>
            <Avatar name={self.name} seed={self.id} size={38} uri={photo} />
          </Pressable>
        ) : null}
      </View>

      <VaultBar />

      <View style={[styles.pill, { backgroundColor: c.primarySoft }]}>
        <ShieldCheck size={13} color={c.onPrimarySoft} strokeWidth={2.4} />
        <AppText variant="caption" color={c.onPrimarySoft} style={{ fontFamily: font.semibold }}>
          {t('home.private')}
        </AppText>
      </View>
      <AppText variant="display" accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={{ marginTop: space.md }}>
        {greeting(t)}, <AppText variant="display" color={c.gold}>{first}</AppText>
      </AppText>

      {/* The vault: the one way in */}
      <Hero style={{ marginTop: space.xl }}>
        <Image source={mark} style={styles.heroMark} accessibilityIgnoresInvertColors />
        <AppText variant="section" color={c.heroMuted}>
          {t('home.vault')}
        </AppText>
        <AppText variant="title" color={c.heroText} style={{ marginTop: space.xs, maxWidth: '62%' }}>
          {empty ? t('home.addFirst') : documents.length === 1 ? t('home.safeOne') : t('home.safeMany', { n: documents.length })}
        </AppText>
        <AppText color={c.heroMuted} style={{ marginTop: space.xs, maxWidth: '62%' }}>
          {empty ? t('home.addFirstSub') : members.length === 1 ? t('home.forOne') : t('home.forPeople', { n: members.length })}
        </AppText>
        <View style={styles.heroFoot}>
          <Pressable
            onPress={() => {
              tap();
              router.navigate('/scan');
            }}
            accessibilityRole="button"
            style={({ pressed }) => [styles.upload, { backgroundColor: c.accent, opacity: pressed ? 0.88 : 1 }]}>
            <Upload size={18} color={c.onAccent} strokeWidth={2.2} />
            <AppText variant="bodyStrong" color={c.onAccent} style={{ fontFamily: font.semibold }}>
              {t('home.upload')}
            </AppText>
          </Pressable>
        </View>
      </Hero>

      {/* Ask: the heart of the app */}
      <View style={[styles.ask, { backgroundColor: c.surface, borderColor: c.border }, elevation(c, 1)]}>
        <Pressable onPress={() => ask()} accessibilityRole="search" accessibilityLabel="Ask about your documents" style={styles.askTap}>
          <Search size={20} color={c.textMuted} />
          {draft ? (
            <>
              <AppText color={c.text} style={{ flex: 1 }} numberOfLines={1}>
                {draft}
              </AppText>
              <View style={[styles.draft, { backgroundColor: c.goldSoft }]}>
                <AppText variant="caption" color={c.gold} style={{ fontFamily: font.semibold }}>
                  {t('home.draft')}
                </AppText>
              </View>
            </>
          ) : (
            <AppText color={c.textFaint} style={{ flex: 1 }} numberOfLines={1}>
              {t('home.askPlaceholder')}
            </AppText>
          )}
        </Pressable>
        <Pressable
          onPress={() => ask(true)}
          accessibilityRole="button"
          accessibilityLabel="Ask by voice"
          hitSlop={6}
          style={({ pressed }) => [styles.mic, { backgroundColor: pressed ? c.insetPressed : c.primarySoft }]}>
          <Mic size={19} color={c.onPrimarySoft} />
        </Pressable>
      </View>

      {!online && documentsState === 'ready' ? (
        <View style={[styles.status, { backgroundColor: c.inset }]}>
          <WifiOff size={16} color={c.textMuted} />
          <AppText variant="label" color={c.textMuted} style={{ flex: 1 }}>
            {t('home.offline')}
          </AppText>
        </View>
      ) : null}

      {waiting > 0 ? (
        <View style={[styles.status, { backgroundColor: c.primarySoft }]}>
          <CloudUpload size={16} color={c.onPrimarySoft} />
          <AppText variant="label" color={c.onPrimarySoft} style={{ flex: 1 }}>
            {online ? t('home.waitingOnline', { n: waiting }) : t('home.waitingOffline', { n: waiting })}
          </AppText>
        </View>
      ) : null}

      {error && documentsState === 'error' ? (
        <View style={{ marginTop: space.xl }}>
          <Banner text={error} action={t('common.retry')} onAction={refresh} />
        </View>
      ) : null}

      {documentsState === 'error' && offlinePinned.length > 0 ? (
        <>
          <SectionTitle title={t('home.availableOffline')} style={{ marginTop: space.xxl }} />
          <Group>
            {offlinePinned.map((d) => (
              <Row
                key={d.id}
                onPress={() => router.push({ pathname: '/view/[id]', params: { id: d.id } })}
                leading={<WifiOff size={18} color={c.textMuted} />}
                title={d.title}
                subtitle={t('home.savedOnPhone')}
              />
            ))}
          </Group>
        </>
      ) : null}

      {/* Shortcuts */}
      {home.shows('shortcuts') ? (
        <View style={styles.shortcuts}>
          <Shortcut icon={NotebookPen} label={t('home.note')} tone="gold" onPress={() => router.push('/note')} />
          <Shortcut icon={CalendarDays} label={t('home.timelineShort')} onPress={() => router.push('/timeline')} />
          <Shortcut icon={Send} label={t('home.share')} onPress={() => router.push('/send')} />
          <Shortcut icon={History} label={t('home.history')} onPress={() => router.push('/history')} />
        </View>
      ) : null}

      {/* Vault check: how complete the family's vault is */}
      {home.shows('check') && documentsState === 'ready' && members.length ? (
        <Pressable
          onPress={() => {
            tap();
            router.push('/checkup');
          }}
          accessibilityRole="button"
          accessibilityLabel={`${t('check.title')}, ${check.score} out of 100`}
          style={({ pressed }) => [styles.check, { backgroundColor: pressed ? c.inset : c.surface, borderColor: c.border }, elevation(c, 1)]}>
          <ScoreRing score={check.score} size={58} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="section" color={c.textFaint}>
              {t('check.title')}
            </AppText>
            <AppText variant="bodyStrong" numberOfLines={1} style={{ marginTop: 2 }}>
              {check.todo.length === 0 ? t('check.perfect') : check.todo.length === 1 ? t('check.leftOne') : t('check.left', { n: check.todo.length })}
            </AppText>
            <AppText variant="caption" color={c.textMuted} numberOfLines={1}>
              {check.todo[0]?.title ?? t('check.perfectSub')}
            </AppText>
          </View>
          <ChevronRight size={18} color={c.textFaint} />
        </Pressable>
      ) : null}

      {/* Family: everyone at a glance */}
      {home.shows('family') && members.length > 1 ? (
        <>
          <SectionTitle title={t('home.family')} style={{ marginTop: space.xxxl }} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.xl }} contentContainerStyle={{ paddingHorizontal: space.xl, gap: space.lg }}>
            {members.map((m) => {
              const n = documents.filter((d) => d.member_id === m.id).length;
              return (
                <Pressable
                  key={m.id}
                  onPress={() => {
                    tap();
                    router.push(`/member/${m.id}`);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${m.name}, ${n} documents`}
                  style={({ pressed }) => [styles.person, pressed && { opacity: 0.7 }]}>
                  <Avatar name={m.name} seed={m.id} size={56} uri={m.id === self?.id ? photo : undefined} ring={c.gold} />
                  <AppText variant="label" numberOfLines={1} style={{ fontFamily: font.semibold, marginTop: space.sm }}>
                    {m.id === self?.id ? t('common.you') : m.name.split(' ')[0]}
                  </AppText>
                  <AppText variant="caption" color={c.textMuted}>
                    {n === 1 ? t('home.familyDoc') : t('home.familyDocs', { n })}
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>
        </>
      ) : null}

      {/* Coming up */}
      {home.shows('comingUp') && !empty ? (
        <>
          <SectionTitle title={t('home.comingUp')} action={t('home.timeline')} onAction={() => router.push('/timeline')} style={{ marginTop: space.xxxl }} />
          {soon.length ? (
            <Group>
              {soon.map((d) => (
                <View key={d.id} style={styles.soonRow}>
                  <Pressable
                    onPress={() => router.push(`/document/${d.id}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`${d.title}, ${d.days === 0 ? 'ends today' : `ends in ${d.days} days`}`}
                    style={({ pressed }) => [styles.soonMain, pressed && { opacity: 0.7 }]}>
                    <DateBlock iso={d.expiry_date} days={d.days} size={46} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <AppText variant="bodyStrong" numberOfLines={2}>
                        {d.title}
                      </AppText>
                      <AppText variant="caption" color={d.days <= 7 ? c.warning : c.textMuted} numberOfLines={1}>
                        {[memberLabel(memberById(d.member_id)), d.days === 0 ? t('home.endsToday') : d.days === 1 ? t('home.endsTomorrow') : t('home.endsIn', { n: d.days })].filter(Boolean).join(' · ')}
                      </AppText>
                    </View>
                  </Pressable>
                  {d.reminders?.length ? (
                    <View accessibilityLabel="Reminder set" style={[styles.remind, { backgroundColor: c.primarySoft }]}>
                      <BellRing size={14} color={c.onPrimarySoft} />
                      <AppText variant="caption" color={c.onPrimarySoft} style={{ fontFamily: font.semibold }}>
                        {t('home.set')}
                      </AppText>
                    </View>
                  ) : (
                    <Pressable
                      onPress={() => {
                        tap();
                        router.push({ pathname: '/document/[id]/reminder', params: { id: d.id } });
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Remind me about ${d.title}`}
                      hitSlop={8}
                      style={({ pressed }) => [styles.remind, { backgroundColor: pressed ? c.insetPressed : c.warningSoft }]}>
                      <Bell size={14} color={c.warning} />
                      <AppText variant="caption" color={c.warning} style={{ fontFamily: font.semibold }}>
                        {t('home.remind')}
                      </AppText>
                    </Pressable>
                  )}
                </View>
              ))}
            </Group>
          ) : (
            <View style={[styles.calm, { backgroundColor: c.surface, borderColor: c.border }]}>
              <CalendarCheck2 size={22} color={c.success} />
              <View style={{ flex: 1 }}>
                <AppText variant="bodyStrong">{t('home.allClear')}</AppText>
                <AppText variant="caption" color={c.textMuted}>
                  {t('home.allClearSub')}
                </AppText>
              </View>
            </View>
          )}
        </>
      ) : null}

      {/* Pinned: the documents you reach for most */}
      {home.shows('pinned') && pinned.length ? (
        <>
          <SectionTitle title={t('home.pinned')} style={{ marginTop: space.xxxl }} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.xl }} contentContainerStyle={{ paddingHorizontal: space.xl, gap: space.md }}>
            {pinned.map((d) => (
              <Pressable
                key={d.id}
                onPress={() => router.push(`/document/${d.id}`)}
                accessibilityRole="button"
                accessibilityLabel={d.title}
                style={({ pressed }) => [styles.pin, { backgroundColor: pressed ? c.inset : c.surface, borderColor: c.border }, elevation(c, 1)]}>
                <DocThumb doc={d} width={52} height={66} />
                <AppText variant="label" numberOfLines={2} style={{ marginTop: space.md, fontFamily: font.semibold }}>
                  {d.title}
                </AppText>
                <AppText variant="caption" color={c.textMuted} numberOfLines={1}>
                  {memberLabel(memberById(d.member_id))}
                </AppText>
              </Pressable>
            ))}
          </ScrollView>
        </>
      ) : null}

      {home.shows('recent') && recent.length > 0 && (
        <>
          <SectionTitle title={t('home.recent')} style={{ marginTop: space.xxxl }} />
          <Group>
            {recent.map((d) => (
              <Row
                key={d.id}
                onPress={() => router.push(`/document/${d.id}`)}
                leading={<DocThumb doc={d} />}
                title={d.title}
                subtitle={[memberLabel(memberById(d.member_id)), formatDate(d.document_date ?? d.created_at)].filter(Boolean).join(' · ')}
                trailing={d.pinned ? <Star size={16} color={c.gold} fill={c.gold} /> : <ChevronRight size={18} color={c.textFaint} />}
                chevron={false}
              />
            ))}
          </Group>
        </>
      )}
    </Screen>
  );
}

function Shortcut({ icon: Icon, label, onPress, tone }: { icon: LucideIcon; label: string; onPress: () => void; tone?: 'danger' | 'gold' }) {
  const c = useColors();
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      accessibilityRole="button"
      style={({ pressed }) => [styles.shortcut, { backgroundColor: pressed ? c.inset : c.surface, borderColor: c.border }, elevation(c, 1)]}>
      <View style={[styles.shortcutIcon, { backgroundColor: tone === 'danger' ? c.dangerSoft : tone === 'gold' ? c.goldSoft : c.primarySoft }]}>
        <Icon size={19} color={tone === 'danger' ? c.danger : tone === 'gold' ? c.gold : c.onPrimarySoft} strokeWidth={2} />
      </View>
      <AppText variant="label" style={{ fontFamily: font.semibold }} numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.xl },
  mark: { width: 34, height: 34, borderRadius: 9 },
  word: { fontFamily: font.bold, fontSize: 19, letterSpacing: -0.4 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  heroMark: { position: 'absolute', right: -6, top: 14, width: 128, height: 128, opacity: 0.96 },
  heroFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, marginTop: space.xl, flexWrap: 'wrap' },
  upload: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 46,
    paddingHorizontal: space.xl,
    borderRadius: radius.pill,
  },
  ask: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingLeft: space.lg,
    paddingRight: 6,
    minHeight: 56,
    marginTop: space.lg,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  askTap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, alignSelf: 'stretch' },
  mic: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  draft: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
  shortcuts: { flexDirection: 'row', gap: space.sm, marginTop: space.lg },
  shortcut: { flex: 1, alignItems: 'center', gap: space.sm, paddingVertical: space.lg, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  shortcutIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  soonRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
  soonMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52 },
  remind: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, height: 30, borderRadius: radius.pill },
  calm: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  pin: { width: 140, padding: space.md, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  check: { flexDirection: 'row', alignItems: 'center', gap: space.lg, marginTop: space.lg, padding: space.lg, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  person: { width: 72, alignItems: 'center' },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.lg, paddingHorizontal: space.lg, paddingVertical: space.md, borderRadius: radius.lg },
});
