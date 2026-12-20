import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, RADIUS, SHADOWS, SPACING } from '../theme/theme';

const VARIANT_STYLES = {
  primary: {
    container: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
    text: { color: COLORS.white },
    iconColor: COLORS.white,
    useShadow: true,
  },
  secondary: {
    container: { backgroundColor: COLORS.secondary, borderColor: COLORS.secondary },
    text: { color: COLORS.white },
    iconColor: COLORS.white,
    useShadow: true,
  },
  success: {
    container: { backgroundColor: COLORS.success, borderColor: COLORS.success },
    text: { color: COLORS.white },
    iconColor: COLORS.white,
    useShadow: true,
  },
  danger: {
    container: { backgroundColor: COLORS.error, borderColor: COLORS.error },
    text: { color: COLORS.white },
    iconColor: COLORS.white,
    useShadow: false,
  },
  outline: {
    container: { backgroundColor: COLORS.surface, borderColor: COLORS.border },
    text: { color: COLORS.text },
    iconColor: COLORS.primary,
    useShadow: false,
  },
};

export default function PrimaryButton({
  title,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  style,
}) {
  const palette = VARIANT_STYLES[variant] || VARIANT_STYLES.primary;
  const isDisabled = disabled || loading;

  return (
    <TouchableOpacity
      activeOpacity={0.82}
      onPress={onPress}
      disabled={isDisabled}
      style={[
        styles.button,
        palette.container,
        palette.useShadow && !isDisabled ? SHADOWS.button : null,
        isDisabled ? styles.disabled : null,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={palette.iconColor} />
      ) : (
        <View style={styles.innerRow}>
          {icon ? (
            <Ionicons
              name={icon}
              size={20}
              color={palette.iconColor}
              style={styles.icon}
            />
          ) : null}
          <Text style={[styles.label, palette.text]}>{title}</Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 54,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm + 4,
  },
  innerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {
    marginRight: SPACING.sm,
  },
  label: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  disabled: {
    opacity: 0.55,
  },
});
