// A row of PIN boxes over one hidden number field: type on the keyboard or the
// phone's number pad; the digits show as dots.
import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { radius, space, useColors } from '@/theme';

export function PinInput({
  value,
  onChange,
  length = 6,
  onDone,
  error,
  autoFocus = true,
  label = 'Security PIN',
}: {
  value: string;
  onChange: (v: string) => void;
  length?: number;
  onDone?: (v: string) => void;
  error?: boolean;
  autoFocus?: boolean;
  label?: string;
}) {
  const c = useColors();
  const ref = useRef<React.ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (autoFocus) setTimeout(() => ref.current?.focus(), 50);
  }, [autoFocus]);

  return (
    <Pressable onPress={() => ref.current?.focus()} accessibilityLabel={label} style={styles.wrap}>
      <View style={styles.row}>
        {Array.from({ length }, (_, i) => {
          const filled = i < value.length;
          const current = i === value.length;
          return (
            <View
              key={i}
              style={[
                styles.box,
                {
                  backgroundColor: c.surface,
                  borderColor: error ? c.danger : current ? c.primary : c.border,
                  borderWidth: current || error ? 2 : 1,
                },
              ]}>
              {filled ? <View style={[styles.dot, { backgroundColor: c.text }]} /> : null}
            </View>
          );
        })}
      </View>
      <TextInput
        ref={ref}
        value={value}
        onChangeText={(t) => {
          const digits = t.replace(/\D/g, '').slice(0, length);
          onChange(digits);
          if (digits.length === length) onDone?.(digits);
        }}
        keyboardType="number-pad"
        inputMode="numeric"
        autoComplete="off"
        maxLength={length}
        secureTextEntry
        caretHidden
        accessibilityLabel={label}
        style={styles.hidden}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { alignSelf: 'center' },
  row: { flexDirection: 'row', gap: space.sm },
  box: { width: 46, height: 54, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 12, height: 12, borderRadius: 6 },
  // kept on screen (not display:none) so browsers and phones still focus it
  hidden: { position: 'absolute', opacity: 0, width: 1, height: 1, left: 0, top: 0 },
});
