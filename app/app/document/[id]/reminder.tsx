import { router, useLocalSearchParams } from 'expo-router';
import { Bell, Check, Mail, Smartphone, Trash2 } from '@/components/icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';

import { DateField } from '@/components/DateField';
import { TimeField } from '@/components/TimeField';
import { Header, Screen } from '@/components/Screen';
import { AppText, Banner, Button, Chip, TextField, tap } from '@/components/ui';
import { setReminders, type Reminder } from '@/lib/api';
import { formatDate } from '@/lib/documents';
import { askNotificationPermission, notificationsSupported } from '@/lib/notifications';
import { BEFORE_OPTIONS, isTime, newReminderId, REPEAT_OPTIONS, timeText, upcoming } from '@/lib/reminders';
import { useT } from '@/lib/i18n';
import { useAppData } from '@/lib/store';
import { useDocument } from '@/lib/useDocument';
import { radius, space, useColors } from '@/theme';

export default function ReminderEditor() {
  const c = useColors();
  const { id, rid } = useLocalSearchParams<{ id: string; rid?: string }>();
  const { doc, update } = useDocument(id);
  const { session, refreshDocuments, reminderTime } = useAppData();
  const { t } = useT();
  const [r, setR] = useState<Reminder | null>(null);
  const [customDays, setCustomDays] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!doc || r) return;
    const existing = rid ? doc.reminders.find((x) => x.id === rid) : undefined;
    const base: Reminder = existing ?? {
      id: newReminderId(),
      on: doc.expiry_date ? 'expiry' : 'date',
      date: null,
      before_days: doc.expiry_date ? 15 : 0,
      channels: notificationsSupported ? ['push', 'email'] : ['email'],
      repeat: 'none',
      label: null,
      time: reminderTime,
    };
    setR(base);
    if (!BEFORE_OPTIONS.some((o) => o.days === base.before_days)) setCustomDays(String(base.before_days));
  }, [doc, r, rid, reminderTime]);

  if (!doc || !r) {
    return (
      <Screen>
        <Header title="Reminder" back />
        <ActivityIndicator color={c.primary} style={{ marginTop: space.huge }} />
      </Screen>
    );
  }

  const editing = !!rid && doc.reminders.some((x) => x.id === rid);
  const isCustom = customDays !== '' || !BEFORE_OPTIONS.some((o) => o.days === r.before_days);
  const next = upcoming(r, doc)[0];
  const toggle = (ch: 'push' | 'email') =>
    setR({ ...r, channels: r.channels.includes(ch) ? r.channels.filter((x) => x !== ch) : [...r.channels, ch] });

  async function save(list: Reminder[]) {
    setSaving(true);
    setError(null);
    try {
      update(await setReminders(doc!.id, list));
      refreshDocuments(); // re-schedules phone notifications
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Please try again.');
      setSaving(false);
    }
  }

  async function submit() {
    if (r!.on === 'date' && !r!.date) return setError('Pick the date this reminder is about.');
    if (r!.on === 'expiry' && !doc!.expiry_date) return setError('This document has no end date. Pick a date instead.');
    if (!r!.channels.length) return setError('Choose phone, email, or both.');
    if (!next) return setError('That date has already passed. Pick a later date or fewer days before.');
    if (r!.channels.includes('push') && notificationsSupported && !(await askNotificationPermission()))
      return setError('Notifications are off for CareKagaz. Turn them on in phone settings, or use email only.');
    const clean = { ...r!, label: r!.label?.trim() || null, date: r!.on === 'date' ? r!.date : null };
    const others = doc!.reminders.filter((x) => x.id !== clean.id);
    save([...others, clean]);
  }

  return (
    <Screen
      footer={
        <View style={{ flexDirection: 'row', gap: space.md }}>
          {editing ? (
            <Button label="Delete" icon={Trash2} kind="danger" onPress={() => save(doc.reminders.filter((x) => x.id !== r.id))} style={{ flex: 1 }} />
          ) : (
            <Button label="Cancel" kind="outline" onPress={() => router.back()} style={{ flex: 1 }} />
          )}
          <Button label={editing ? 'Save' : 'Set reminder'} icon={Check} onPress={submit} loading={saving} style={{ flex: 2 }} />
        </View>
      }>
      <Header title={editing ? 'Edit reminder' : 'Set reminder'} back subtitle={doc.title} />

      <Label text="Remind me about" />
      <View style={styles.wrap}>
        {doc.expiry_date ? (
          <Chip label={`End date · ${formatDate(doc.expiry_date)}`} selected={r.on === 'expiry'} onPress={() => setR({ ...r, on: 'expiry' })} />
        ) : null}
        <Chip label="A date I choose" selected={r.on === 'date'} onPress={() => setR({ ...r, on: 'date' })} />
      </View>
      {r.on === 'date' ? (
        <View style={{ marginTop: space.md }}>
          <DateField label="Date" value={r.date} onChange={(v) => setR({ ...r, date: v })} clearable={false} />
        </View>
      ) : null}

      <Label text="When" />
      <View style={styles.wrap}>
        {BEFORE_OPTIONS.map((o) => (
          <Chip
            key={o.days}
            label={o.label}
            selected={!isCustom && r.before_days === o.days}
            onPress={() => {
              setCustomDays('');
              setR({ ...r, before_days: o.days });
            }}
          />
        ))}
        <Chip label="Custom" selected={isCustom} onPress={() => setCustomDays(String(r.before_days || 3))} />
      </View>
      {isCustom ? (
        <TextField
          label="Days before"
          value={customDays}
          keyboardType="number-pad"
          maxLength={3}
          onChangeText={(t) => {
            const n = t.replace(/\D/g, '');
            setCustomDays(n);
            setR({ ...r, before_days: Math.min(365, Number(n || 0)) });
          }}
          style={{ marginTop: space.md }}
        />
      ) : null}

      <Label text={t('remEdit.time')} />
      <TimeField value={isTime(r.time) ? r.time : '09:00'} onChange={(t) => setR({ ...r, time: t })} hint={t('remEdit.timeHint')} />

      <Label text="How" />
      <View style={{ gap: space.sm }}>
        <Toggle
          icon={Smartphone}
          title="Phone notification"
          body={notificationsSupported ? 'On this phone' : 'On your phone, in the CareKagaz app'}
          on={r.channels.includes('push')}
          onPress={() => toggle('push')}
        />
        <Toggle icon={Mail} title="Email" body={session?.user.email ?? 'To your sign-in email'} on={r.channels.includes('email')} onPress={() => toggle('email')} />
      </View>
      {r.channels.includes('email') ? (
        <AppText variant="caption" color={c.textMuted} style={{ marginTop: space.sm }}>
          {"Emails arrive within 5 minutes of the time you set. If one is in Spam, mark it \"Not spam\" once."}
        </AppText>
      ) : null}

      <Label text="Repeat" />
      <View style={styles.wrap}>
        {REPEAT_OPTIONS.map((o) => (
          <Chip key={o.key} label={o.label} selected={r.repeat === o.key} onPress={() => setR({ ...r, repeat: o.key })} />
        ))}
      </View>

      <TextField
        label="Note (optional)"
        value={r.label ?? ''}
        onChangeText={(t) => setR({ ...r, label: t })}
        placeholder="e.g. Renew the policy online"
        maxLength={80}
        style={{ marginTop: space.xl }}
      />

      <View style={[styles.preview, { backgroundColor: next ? c.primarySoft : c.warningSoft }]}>
        <Bell size={20} color={next ? c.onPrimarySoft : c.warning} />
        <AppText style={{ flex: 1 }} color={next ? c.onPrimarySoft : c.warning}>
          {next
            ? `You'll be reminded on ${next.fireAt.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} at ${timeText(r.time)}${r.repeat !== 'none' ? `, then ${r.repeat === 'monthly' ? 'every month' : 'every year'}` : ''}.`
            : r.on === 'date' && !r.date
              ? 'Pick a date to see when you will be reminded.'
              : 'This date has passed. Choose a later date.'}
        </AppText>
      </View>

      {error ? (
        <View style={{ marginTop: space.lg }}>
          <Banner text={error} />
        </View>
      ) : null}
      {Platform.OS === 'web' && r.channels.includes('push') ? (
        <AppText variant="caption" color={c.textMuted} style={{ marginTop: space.md }}>
          Phone notifications reach you once you sign in to the CareKagaz app on your phone.
        </AppText>
      ) : null}
    </Screen>
  );
}

function Label({ text }: { text: string }) {
  const c = useColors();
  return (
    <AppText variant="label" color={c.textMuted} style={{ marginTop: space.xl, marginBottom: space.sm }}>
      {text}
    </AppText>
  );
}

function Toggle({
  icon: Icon,
  title,
  body,
  on,
  disabled,
  onPress,
}: {
  icon: typeof Bell;
  title: string;
  body: string;
  on: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const c = useColors();
  return (
    <Pressable
      onPress={() => {
        if (disabled) return;
        tap();
        onPress();
      }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled }}
      style={({ pressed }) => [
        styles.toggle,
        { backgroundColor: pressed ? c.insetPressed : c.inset, borderColor: on ? c.primary : 'transparent', opacity: disabled ? 0.55 : 1 },
      ]}>
      <Icon size={22} color={on ? c.primary : c.textMuted} />
      <View style={{ flex: 1 }}>
        <AppText variant="bodyStrong">{title}</AppText>
        <AppText variant="caption" color={c.textMuted} numberOfLines={1}>
          {body}
        </AppText>
      </View>
      <View style={[styles.box, { borderColor: on ? c.primary : c.textFaint, backgroundColor: on ? c.primary : 'transparent' }]}>
        {on ? <Check size={14} color={c.onPrimary} strokeWidth={3} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.md, borderWidth: 1.5 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  preview: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.md, marginTop: space.xl },
});
