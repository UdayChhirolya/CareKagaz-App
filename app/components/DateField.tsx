import DateTimePicker from '@react-native-community/datetimepicker';
import { CalendarDays, X } from '@/components/icons';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { formatDate } from '@/lib/documents';
import { font, radius, space, useColors } from '@/theme';

import { AppText } from './ui';

const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function DateField({
  label,
  value,
  onChange,
  placeholder = 'Pick a date',
  clearable = true,
}: {
  label: string;
  value: string | null | undefined;
  onChange: (iso: string | null) => void;
  placeholder?: string;
  clearable?: boolean;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const current = value ? new Date(`${value}T00:00:00`) : new Date();
  return (
    <View>
      <AppText variant="label" color={c.textMuted} style={{ marginBottom: space.sm }}>
        {label}
      </AppText>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ? formatDate(value) : 'not set'}`}
        style={[styles.field, { backgroundColor: c.inset }]}>
        <CalendarDays size={20} color={c.textMuted} />
        <AppText style={{ flex: 1 }} color={value ? c.text : c.textFaint}>
          {value ? formatDate(value) : placeholder}
        </AppText>
        {value && clearable ? (
          <Pressable onPress={() => onChange(null)} hitSlop={10} accessibilityLabel={`Clear ${label}`}>
            <X size={18} color={c.textMuted} />
          </Pressable>
        ) : null}
      </Pressable>
      {open ? (
        <DateTimePicker
          value={current}
          mode="date"
          display={Platform.OS === 'ios' ? 'inline' : 'default'}
          onChange={(e, d) => {
            setOpen(Platform.OS === 'ios' && e.type !== 'dismissed' ? open : false);
            if (e.type === 'set' && d) onChange(toIso(d));
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    minHeight: 52,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  text: { fontFamily: font.regular },
});
