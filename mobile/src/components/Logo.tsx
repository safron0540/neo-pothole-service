import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { colors } from '../theme';

export function Logo({ size = 'small' }: { size?: 'small' | 'large' }) {
  const big = size === 'large';
  return (
    <View style={styles.row}>
      <Svg width={big ? 36 : 24} height={big ? 42 : 28} viewBox="0 0 48 52" accessibilityLabel="Логотип NEO-СЕРВИС">
        <Path d="M2 2h44l-6 8H14l11 25-8 4L5 10H2z" fill="#C32915" />
        <Path d="m10 18 8-4 12 25h14l-6 9H25z" fill="#D56B49" />
      </Svg>
      <View>
        <Text style={[styles.title, big && styles.titleBig]}>NEO-СЕРВИС:</Text>
        <Text style={[styles.title, big && styles.titleBig]}>ЯМОЧНЫЙ РЕМОНТ</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 11, fontWeight: '800', color: colors.text, lineHeight: 13 },
  titleBig: { fontSize: 20, lineHeight: 24 },
});
