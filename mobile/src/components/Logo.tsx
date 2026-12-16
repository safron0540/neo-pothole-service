import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme';

export function Logo({ size = 'small' }: { size?: 'small' | 'large' }) {
  const big = size === 'large';
  return (
    <View style={styles.row}>
      <Image
        source={require('../../assets/brand-mark.png')}
        style={[styles.mark, big && styles.markBig]}
        resizeMode="contain"
        accessible={false}
      />
      <View>
        <Text style={[styles.title, big && styles.titleBig]}>NEO-СЕРВИС:</Text>
        <Text style={[styles.title, big && styles.titleBig]}>ЯМОЧНЫЙ РЕМОНТ</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  mark: { width: 30, height: 40 },
  markBig: { width: 48, height: 64 },
  title: { fontSize: 11, fontWeight: '800', color: colors.text, lineHeight: 13 },
  titleBig: { fontSize: 20, lineHeight: 24 },
});
