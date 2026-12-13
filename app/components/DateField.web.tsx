import { createElement } from 'react';
import { View } from 'react-native';

import { font, radius, space, useColors } from '@/theme';

import { AppText } from './ui';

export function DateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null | undefined;
  onChange: (iso: string | null) => void;
  placeholder?: string;
  clearable?: boolean;
}) {
  const c = useColors();
  return (
    <View>
      <AppText variant="label" color={c.textMuted} style={{ marginBottom: space.sm }}>
        {label}
      </AppText>
      {createElement('input', {
        type: 'date',
        value: value ?? '',
        'aria-label': label,
        onChange: (e: { target: { value: string } }) => onChange(e.target.value || null),
        style: {
          minHeight: 52,
          borderRadius: radius.md,
          border: 'none',
          padding: `0 ${space.lg}px`,
          background: c.inset,
          color: value ? c.text : c.textFaint,
          fontFamily: font.regular,
          fontSize: 16,
          outline: 'none',
          width: '100%',
          boxSizing: 'border-box',
          colorScheme: 'light dark',
        },
      })}
    </View>
  );
}
