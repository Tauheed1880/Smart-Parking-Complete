import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Card from '../components/Card';
import PrimaryButton from '../components/PrimaryButton';
import ScreenContainer from '../components/ScreenContainer';
import { API_BASE_URL } from '../config';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '../theme/theme';

export default function HomeScreen({ navigation }) {
  return (
    <ScreenContainer edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.hero}>
        <View style={styles.logoBadge}>
          <Ionicons name="car-sport" size={38} color={COLORS.primary} />
        </View>
        <Text style={styles.title}>Smart Parking</Text>
        <Text style={styles.subtitle}>
          Check your parking session, review fee breakdown, and complete payment seamlessly.
        </Text>
      </View>

      <Card style={styles.actionCard}>
        <Text style={styles.sectionLabel}>Find Your Vehicle</Text>
        <Text style={styles.cardHint}>
          Choose how you would like to look up your active parking session.
        </Text>

        <PrimaryButton
          title="Enter Vehicle Number"
          icon="keypad-outline"
          onPress={() => navigation.navigate('VehicleInput')}
          style={styles.primaryAction}
        />

        <PrimaryButton
          title="Scan QR Code"
          icon="qr-code-outline"
          variant="outline"
          onPress={() => navigation.navigate('QRScanner')}
        />
      </Card>

      <Card style={styles.guideCard}>
        <Text style={styles.sectionLabel}>How It Works</Text>
        <View style={styles.stepRow}>
          <View style={styles.stepCircle}>
            <Text style={styles.stepNumber}>1</Text>
          </View>
          <Text style={styles.stepText}>
            Enter your vehicle registration plate or scan your parking QR ticket.
          </Text>
        </View>
        <View style={styles.stepRow}>
          <View style={styles.stepCircle}>
            <Text style={styles.stepNumber}>2</Text>
          </View>
          <Text style={styles.stepText}>
            Review live parking duration and server-calculated fee breakdown.
          </Text>
        </View>
        <View style={[styles.stepRow, styles.stepLast]}>
          <View style={styles.stepCircle}>
            <Text style={styles.stepNumber}>3</Text>
          </View>
          <Text style={styles.stepText}>
            Initiate payment and verify your payment confirmation before exit.
          </Text>
        </View>
      </Card>

      <View style={styles.footer}>
        <Ionicons name="server-outline" size={14} color={COLORS.textMuted} />
        <Text style={styles.footerText}>Server: {API_BASE_URL}</Text>
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  hero: {
    alignItems: 'center',
    paddingVertical: SPACING.lg,
  },
  logoBadge: {
    width: 78,
    height: 78,
    borderRadius: RADIUS.lg + 4,
    backgroundColor: COLORS.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.md,
  },
  title: {
    ...TYPOGRAPHY.h1,
    textAlign: 'center',
  },
  subtitle: {
    ...TYPOGRAPHY.body,
    textAlign: 'center',
    marginTop: SPACING.sm,
    paddingHorizontal: SPACING.sm,
  },
  actionCard: {
    marginBottom: SPACING.md,
  },
  sectionLabel: {
    ...TYPOGRAPHY.label,
    marginBottom: SPACING.xs,
  },
  cardHint: {
    ...TYPOGRAPHY.body,
    fontSize: 14,
    marginBottom: SPACING.md,
  },
  primaryAction: {
    marginBottom: SPACING.sm + 4,
  },
  guideCard: {
    marginBottom: SPACING.md,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: SPACING.sm + 4,
  },
  stepLast: {
    marginBottom: 0,
  },
  stepCircle: {
    width: 28,
    height: 28,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACING.sm + 4,
  },
  stepNumber: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.primary,
  },
  stepText: {
    ...TYPOGRAPHY.body,
    fontSize: 14,
    flex: 1,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: SPACING.sm,
    gap: 6,
  },
  footerText: {
    ...TYPOGRAPHY.caption,
  },
});
