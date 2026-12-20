import React from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, RADIUS, SPACING } from '../theme/theme';

export function showErrorAlert(title, message, onConfirm) {
  Alert.alert(
    title || 'Something Went Wrong',
    message || 'An unexpected error occurred.',
    [{ text: 'OK', onPress: onConfirm }]
  );
}

export function ErrorBanner({ message, onDismiss, style }) {
  if (!message) return null;

  return (
    <View style={[styles.banner, style]}>
      <Ionicons name="alert-circle" size={20} color={COLORS.error} style={styles.icon} />
      <Text style={styles.message}>{message}</Text>
      {onDismiss ? (
        <TouchableOpacity onPress={onDismiss} hitSlop={8} accessibilityLabel="Dismiss error">
          <Ionicons name="close" size={18} color={COLORS.error} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.errorLight,
    borderColor: '#FCA5A5',
    borderWidth: 1,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    marginBottom: SPACING.md,
  },
  icon: {
    marginRight: SPACING.sm,
  },
  message: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
    color: '#991B1B',
    lineHeight: 20,
    marginRight: SPACING.sm,
  },
});
