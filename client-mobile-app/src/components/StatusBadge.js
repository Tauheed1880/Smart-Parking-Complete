import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme/theme';

const STATUS_MAP = {
  paid: { bg: COLORS.successLight, text: COLORS.success, label: 'Paid' },
  success: { bg: COLORS.successLight, text: COLORS.success, label: 'Success' },
  inside: { bg: COLORS.primaryLight, text: COLORS.primary, label: 'Inside' },
  exited: { bg: COLORS.surfaceAlt, text: COLORS.textSecondary, label: 'Exited' },
  pending: { bg: COLORS.warningLight, text: COLORS.warning, label: 'Pending' },
  unpaid: { bg: COLORS.warningLight, text: COLORS.warning, label: 'Unpaid' },
  failed: { bg: COLORS.errorLight, text: COLORS.error, label: 'Failed' },
};

export default function StatusBadge({ status, style }) {
  const key = String(status || '').trim().toLowerCase();
  const config = STATUS_MAP[key] || {
    bg: COLORS.surfaceAlt,
    text: COLORS.textSecondary,
    label: status || 'Unknown',
  };

  return (
    <View style={[styles.badge, { backgroundColor: config.bg }, style]}>
      <Text style={[styles.text, { color: config.text }]}>{config.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: SPACING.sm + 4,
    paddingVertical: SPACING.xs + 1,
    borderRadius: RADIUS.pill,
  },
  text: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
});
