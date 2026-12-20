import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, SPACING, TYPOGRAPHY } from '../theme/theme';

export default function InfoRow({
  label,
  value,
  icon,
  highlight = false,
  isLast = false,
}) {
  return (
    <View style={[styles.row, !isLast && styles.rowBorder]}>
      <View style={styles.left}>
        {icon ? (
          <Ionicons
            name={icon}
            size={18}
            color={COLORS.textMuted}
            style={styles.icon}
          />
        ) : null}
        <Text style={styles.label}>{label}</Text>
      </View>
      <Text style={[styles.value, highlight && styles.highlightValue]} numberOfLines={2}>
        {value ?? '—'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: SPACING.sm + 4,
    gap: SPACING.sm,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
  },
  icon: {
    marginRight: SPACING.sm,
  },
  label: {
    ...TYPOGRAPHY.body,
    fontSize: 14,
    color: COLORS.textSecondary,
  },
  value: {
    ...TYPOGRAPHY.bodyBold,
    fontSize: 14,
    color: COLORS.text,
    textAlign: 'right',
    flexShrink: 1,
  },
  highlightValue: {
    color: COLORS.primary,
    fontSize: 16,
    fontWeight: '700',
  },
});
