import { useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { AppText } from '@/components/ui';
import { font, useColors } from '@/theme';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** A score out of 100 drawn as a ring that fills when it first appears. */
export function ScoreRing({ score, size = 64, stroke = 6 }: { score: number; size?: number; stroke?: number }) {
  const c = useColors();
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  const fill = useState(() => new Animated.Value(0))[0];

  useEffect(() => {
    Animated.timing(fill, { toValue: score, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [fill, score]);

  const color = score >= 80 ? c.success : score >= 50 ? c.gold : c.warning;
  const offset = fill.interpolate({ inputRange: [0, 100], outputRange: [length, 0] });

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel={`Score ${score} out of 100`}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.inset} strokeWidth={stroke} fill="none" />
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${length} ${length}`}
          strokeDashoffset={offset}
        />
      </Svg>
      <AppText style={{ fontFamily: font.bold, fontSize: size * 0.3, letterSpacing: -0.5 }} tabular>
        {score}
      </AppText>
    </View>
  );
}
