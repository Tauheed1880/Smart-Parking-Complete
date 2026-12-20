import React, { useState } from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Card from '../components/Card';
import { ErrorBanner } from '../components/ErrorAlert';
import InfoRow from '../components/InfoRow';
import LoadingOverlay from '../components/LoadingOverlay';
import PrimaryButton from '../components/PrimaryButton';
import ScreenContainer from '../components/ScreenContainer';
import {
  buildSessionPayload,
  checkPaymentStatus,
  formatCurrency,
  formatVehicleType,
  initiatePayment,
} from '../services/parkingApi';
import { COLORS, RADIUS, SHADOWS, SPACING, TYPOGRAPHY } from '../theme/theme';

const PAYMENT_METHODS = [
  {
    id: 'jazzcash',
    title: 'JazzCash',
    subtitle: 'Mobile Wallet • Instant Confirmation',
    logo: require('../../assets/logos/jazzcash.png'),
    accentColor: '#DC2626',
  },
  {
    id: 'easypaisa',
    title: 'EasyPaisa',
    subtitle: 'Easypaisa Digital Bank • Instant Pay',
    logo: require('../../assets/logos/easypaisa.png'),
    accentColor: '#16A34A',
  },
  {
    id: 'meezan_bank',
    title: 'Meezan Bank',
    subtitle: 'Featured Bank Transfer • Raast / IBFT',
    logo: require('../../assets/logos/meezan_bank.png'),
    featuredLabel: 'Featured Bank',
    accentColor: '#6B21A8',
    featuredBg: '#F3E8FF',
    featuredBorder: '#D8B4FE',
  },
  {
    id: 'cash_exit',
    title: 'Pay Cash at Exit Gate',
    subtitle: 'Settle with parking attendant at exit',
    icon: 'cash-outline',
    accentColor: COLORS.success,
  },
];

export default function PaymentScreen({ route, navigation }) {
  const session = route.params?.session || {};
  const [selectedMethod, setSelectedMethod] = useState('jazzcash');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const activeMethod =
    PAYMENT_METHODS.find((method) => method.id === selectedMethod) || PAYMENT_METHODS[0];

  async function handleInitiatePayment() {
    if (!session.feeId) {
      setErrorMessage(
        'No fee record ID found for this vehicle. Please refresh parking details first.'
      );
      return;
    }

    setErrorMessage('');
    setLoading(true);
    try {
      if (selectedMethod === 'cash_exit') {
        const result = await checkPaymentStatus(session.feeId);
        const updatedSession = buildSessionPayload(session.rawVehicle, result.fee);
        const isAlreadyPaid = result.status === 'Success';

        navigation.replace('PaymentStatus', {
          status: result.status,
          message: isAlreadyPaid
            ? result.message
            : `Pay ${formatCurrency(updatedSession.totalFee)} in cash to the exit gate attendant. Tap Refresh Payment Status once settled.`,
          session: updatedSession,
        });
        return;
      }

      const result = await initiatePayment(session.feeId);
      const updatedSession = buildSessionPayload(session.rawVehicle, result.fee);

      navigation.replace('PaymentStatus', {
        status: result.status,
        message:
          result.status === 'Success'
            ? `Paid via ${activeMethod.title}. ${result.message}`
            : result.message,
        session: updatedSession,
      });
    } catch (error) {
      navigation.replace('PaymentStatus', {
        status: 'Failed',
        message: error.message || 'Payment could not be completed.',
        session,
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <ScreenContainer>
      <LoadingOverlay
        visible={loading}
        message={`Processing ${activeMethod.title} request...`}
      />

      <View style={styles.header}>
        <Text style={styles.title}>Confirm & Pay</Text>
        <Text style={styles.subtitle}>
          Select your preferred payment method and tap Initiate Payment to settle your fee.
        </Text>
      </View>

      <ErrorBanner message={errorMessage} onDismiss={() => setErrorMessage('')} />

      <Card style={styles.summaryCard}>
        <Text style={styles.sectionLabel}>Payment Summary</Text>
        <InfoRow
          icon="car-outline"
          label="Vehicle Number"
          value={session.plateNumber || 'Unknown'}
        />
        <InfoRow
          icon="pricetag-outline"
          label="Vehicle Type"
          value={formatVehicleType(session.vehicleType)}
        />
        <InfoRow
          icon="document-text-outline"
          label="Fee Reference"
          value={session.feeId ? `#${session.feeId}` : 'Unavailable'}
        />
        <InfoRow
          icon="cash-outline"
          label="Total Payable"
          value={formatCurrency(session.totalFee)}
          highlight
          isLast
        />
      </Card>

      <Text style={styles.methodsHeading}>Choose Payment Method</Text>

      <View style={styles.methodsList}>
        {PAYMENT_METHODS.map((method) => {
          const isSelected = selectedMethod === method.id;
          const isFeatured = Boolean(method.featuredLabel);

          return (
            <TouchableOpacity
              key={method.id}
              activeOpacity={0.85}
              disabled={loading}
              onPress={() => setSelectedMethod(method.id)}
              style={[
                styles.methodCard,
                isFeatured && !isSelected
                  ? { borderColor: method.featuredBorder }
                  : null,
                isSelected
                  ? {
                      borderColor: method.accentColor || COLORS.primary,
                      backgroundColor: '#F8FAFF',
                    }
                  : null,
              ]}
            >
              <View style={styles.methodRow}>
                {method.logo ? (
                  <View style={styles.logoFrame}>
                    <Image
                      source={method.logo}
                      style={styles.brandLogo}
                      resizeMode="contain"
                    />
                  </View>
                ) : (
                  <View style={[styles.logoFrame, styles.cashIconFrame]}>
                    <Ionicons
                      name={method.icon || 'cash-outline'}
                      size={26}
                      color={COLORS.success}
                    />
                  </View>
                )}

                <View style={styles.methodTextWrap}>
                  <View style={styles.titleRow}>
                    <Text style={styles.methodTitle}>{method.title}</Text>
                    {method.featuredLabel ? (
                      <View
                        style={[
                          styles.featuredBadge,
                          { backgroundColor: method.featuredBg || COLORS.primaryLight },
                        ]}
                      >
                        <Text
                          style={[
                            styles.featuredBadgeText,
                            { color: method.accentColor || COLORS.primary },
                          ]}
                        >
                          {method.featuredLabel}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.methodSub}>{method.subtitle}</Text>
                </View>

                <View
                  style={[
                    styles.radioOuter,
                    isSelected && {
                      borderColor: method.accentColor || COLORS.primary,
                    },
                  ]}
                >
                  {isSelected ? (
                    <View
                      style={[
                        styles.radioInner,
                        { backgroundColor: method.accentColor || COLORS.primary },
                      ]}
                    />
                  ) : null}
                </View>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      <PrimaryButton
        title="Initiate Payment"
        icon="card-outline"
        onPress={handleInitiatePayment}
        loading={loading}
        style={styles.payButton}
      />

      <PrimaryButton
        title="Back to Fee Details"
        icon="arrow-back-outline"
        variant="outline"
        onPress={() => navigation.goBack()}
        disabled={loading}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    marginBottom: SPACING.md,
  },
  title: {
    ...TYPOGRAPHY.h2,
    marginBottom: SPACING.xs,
  },
  subtitle: {
    ...TYPOGRAPHY.body,
  },
  summaryCard: {
    marginBottom: SPACING.md,
  },
  sectionLabel: {
    ...TYPOGRAPHY.label,
    marginBottom: SPACING.xs,
  },
  methodsHeading: {
    ...TYPOGRAPHY.label,
    marginBottom: SPACING.sm,
    marginTop: SPACING.xs,
  },
  methodsList: {
    gap: SPACING.sm + 2,
    marginBottom: SPACING.lg,
  },
  methodCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    ...SHADOWS.card,
  },
  methodRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  logoFrame: {
    width: 82,
    height: 46,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 8,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACING.md,
  },
  cashIconFrame: {
    backgroundColor: COLORS.successLight,
    borderColor: '#BBF7D0',
  },
  brandLogo: {
    width: '100%',
    height: '100%',
  },
  methodTextWrap: {
    flex: 1,
    marginRight: SPACING.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  methodTitle: {
    ...TYPOGRAPHY.h3,
    fontSize: 15,
  },
  featuredBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  featuredBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  methodSub: {
    ...TYPOGRAPHY.body,
    fontSize: 12.5,
    lineHeight: 17,
    marginTop: 2,
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: RADIUS.pill,
    borderWidth: 2,
    borderColor: COLORS.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 11,
    height: 11,
    borderRadius: RADIUS.pill,
  },
  payButton: {
    marginBottom: SPACING.sm + 4,
  },
});
