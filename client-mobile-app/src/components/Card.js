import React from 'react';
import { StyleSheet, View } from 'react-native';
import { COMMON_STYLES } from '../theme/theme';

export default function Card({ children, style }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  card: {
    ...COMMON_STYLES.card,
  },
});
