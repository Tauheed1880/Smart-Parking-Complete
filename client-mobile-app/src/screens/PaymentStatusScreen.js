import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Card from '../components/Card';
import { ErrorBanner, showErrorAlert } from '../components/ErrorAlert';
import InfoRow from '../components/InfoRow';
import LoadingOverlay from '../components/LoadingOverlay';
import PrimaryButton from '../components/PrimaryButton';
import ScreenContainer from '../components/ScreenContainer';
import StatusBadge from '../components/StatusBadge';
import {
  buildSessionPayload,
  checkPaymentStatus,
  formatCurrency,
} from '../services/parkingApi';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '../theme/theme';

const STATUS_UI = {
  Success: {
    icon: 'checkmark-circle',
    color: COLORS.success,
    bg: COLORS.successLight,
    title: 'Payment Successful',
    defaultMessage: 'Your parking payment is confirmed. You may proceed to exit.',
  },
  Pending: {
    icon: 'time',
    color: COLORS.warning,
    bg: COLORS.warningLight,
    title: 'Payment Pending',
    defaultMessage: 'Payment is awaiting confirmation from the parking server.',
  },
  Failed: {
    icon: 'close-circle',
    color: COLORS.error,
    bg: COLORS.errorLight,
    title: 'Payment Failed',
    defaultMessage: 'We could not complete your payment. Please try again.',
  },
};

export default function PaymentStatusScreen({ route, navigation }) {
  const initialStatus = route.params?.status || 'Pending';
  const [status, setStatus] = useState(
    STATUS_UI[initialStatus] ? initialStatus : 'Pending'
  );
  const [message, setMessage] = useState(
    route.params?.message || STATUS_UI[initialStatus]?.defaultMessage || ''
  );
  const [session, setSession] = useState(route.params?.session || {});
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const theme = STATUS_UI[status] || STATUS_UI.Pending;

  async function handleRefreshStatus() {
    if (!session.feeId) {
      showErrorAlert('Cannot Refresh', 'No fee reference ID is available.');
      return;
    }

    setErrorMessage('');
    setLoading(true);
    try {
      const result = await checkPaymentStatus(session.feeId);
      setStatus(result.status);
      setMessage(result.message);
      setSession(buildSessionPayload(session.rawVehicle, result.fee));
    } catch (error) {
      setErrorMessage(error.message);
      showErrorAlert('Status Check Failed', error.message);
    } finally {
      setLoading(false);
    }
  }

  function handleRetryPayment() {
    navigation.replace('Payment', { session });
  }

  function handleGoHome() {
    navigation.popToTop();
  }

  return (
    <ScreenContainer>
      <LoadingOverlay visible={loading} message="Checking payment status..." />

      <ErrorBanner message={errorMessage} onDismiss={() => setErrorMessage('')} />

      <Card style={styles.statusCard}>
        <View style={[styles.iconCircle, { backgroundColor: theme.bg }]}>
          <Ionicons name={theme.icon} size={52} color={theme.color} />
        </View>

        <StatusBadge status={status} style={styles.badge} />
        <Text style={styles.title}>{theme.title}</Text>
        <Text style={styles.message}>{message || theme.defaultMessage}</Text>
      </Card>

      <Card style={styles.receiptCard}>
        <Text style={styles.sectionLabel}>Transaction Details</Text>
        <InfoRow
          icon="car-outline"
          label="Vehicle Number"
          value={session.plateNumber || 'Unknown'}
        />
        <InfoRow
          icon="document-text-outline"
          label="Fee Reference"
          value={session.feeId ? `#${session.feeId}` : '—'}
        />
        <InfoRow
          icon="cash-outline"
          label="Total Amount"
          value={formatCurrency(session.totalFee)}
          highlight
        />
        <InfoRow
          icon="shield-outline"
          label="Server Payment Status"
          value={session.paymentStatus || status}
          isLast
        />
      </Card>

      {status === 'Pending' ? (
        <PrimaryButton
          title="Refresh Payment Status"
          icon="refresh-outline"
          onPress={handleRefreshStatus}
          loading={loading}
          style={styles.actionButton}
        />
      ) : null}

      {status === 'Failed' ? (
        <PrimaryButton
          title="Retry Payment"
          icon="card-outline"
          variant="danger"
          onPress={handleRetryPayment}
          style={styles.actionButton}
        />
      ) : null}

      <PrimaryButton
        title="Back to Home"
        icon="home-outline"
        variant={status === 'Success' ? 'primary' : 'outline'}
        onPress={handleGoHome}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  statusCard: {
    alignItems: 'center',
    paddingVertical: SPACING.xl,
    marginBottom: SPACING.md,
  },
  iconCircle: {
    width: 92,
    height: 92,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.md,
  },
  badge: {
    alignSelf: 'center',
    marginBottom: SPACING.sm,
  },
  title: {
    ...TYPOGRAPHY.h2,
    textAlign: 'center',
    marginBottom: SPACING.xs,
  },
  message: {
    ...TYPOGRAPHY.body,
    textAlign: 'center',
    paddingHorizontal: SPACING.sm,
  },
  receiptCard: {
    marginBottom: SPACING.lg,
  },
  sectionLabel: {
    ...TYPOGRAPHY.label,
    marginBottom: SPACING.xs,
  },
  actionButton: {
    marginBottom: SPACING.sm + 4,
  },
});
