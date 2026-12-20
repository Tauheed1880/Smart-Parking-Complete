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
  formatCurrency,
  formatDuration,
  refreshParkingSession,
} from '../services/parkingApi';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '../theme/theme';

export default function FeeDetailsScreen({ route, navigation }) {
  const [session, setSession] = useState(route.params?.session || {});
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const isPaid = String(session.paymentStatus || '').trim().toLowerCase() === 'paid';
  const hasCalculatedTotal =
    session.totalFee !== null && session.totalFee !== undefined && session.totalFee !== '';

  async function handleRefresh() {
    setErrorMessage('');
    setLoading(true);
    try {
      const updated = await refreshParkingSession({
        plateNumber: session.plateNumber,
        feeId: session.feeId,
      });
      setSession(updated);
    } catch (error) {
      setErrorMessage(error.message);
      showErrorAlert('Refresh Failed', error.message);
    } finally {
      setLoading(false);
    }
  }

  function handleContinue() {
    if (isPaid) {
      navigation.navigate('PaymentStatus', {
        status: 'Success',
        message: 'This parking fee has already been settled on the server.',
        session,
      });
      return;
    }
    navigation.navigate('Payment', { session });
  }

  return (
    <ScreenContainer>
      <LoadingOverlay visible={loading} message="Fetching latest fee details..." />

      <ErrorBanner message={errorMessage} onDismiss={() => setErrorMessage('')} />

      <Card style={styles.totalCard}>
        <View style={styles.totalHeader}>
          <Text style={styles.sectionLabel}>Total Payable Amount</Text>
          <StatusBadge status={isPaid ? 'Paid' : 'Unpaid'} />
        </View>

        <Text style={styles.totalAmount}>
          {hasCalculatedTotal ? formatCurrency(session.totalFee) : 'Pending Assessment'}
        </Text>

        <Text style={styles.plateCaption}>
          Vehicle: {session.plateNumber || 'Unknown'}
          {session.feeId ? `  •  Fee #${session.feeId}` : ''}
        </Text>
      </Card>

      <Card style={styles.breakdownCard}>
        <Text style={styles.sectionLabel}>Fee Breakdown</Text>

        <InfoRow
          icon="time-outline"
          label="Parked Duration"
          value={formatDuration(session.durationMinutes)}
        />
        <InfoRow
          icon="pricetag-outline"
          label={
            session.rateBaseFee !== null
              ? `Base Fee (${formatCurrency(session.rateBaseFee)} rate)`
              : 'Base Fee'
          }
          value={formatCurrency(session.baseFee)}
        />
        <InfoRow
          icon="hourglass-outline"
          label="Additional Hours"
          value={
            session.additionalHours !== null && session.additionalHours !== undefined
              ? `${session.additionalHours} hr(s)`
              : 'Pending Assessment'
          }
        />
        <InfoRow
          icon="add-circle-outline"
          label={
            session.rateAdditionalHourly !== null
              ? `Additional Fee (${formatCurrency(session.rateAdditionalHourly)}/hr)`
              : 'Additional Fee'
          }
          value={formatCurrency(session.additionalFee)}
        />
        <InfoRow
          icon="wallet-outline"
          label="Total Payable"
          value={formatCurrency(session.totalFee)}
          highlight
          isLast
        />
      </Card>

      {!hasCalculatedTotal && !isPaid ? (
        <View style={styles.infoNote}>
          <Ionicons name="information-circle-outline" size={20} color={COLORS.primary} />
          <Text style={styles.infoNoteText}>
            The server has not finalized exit assessment yet. Total fee will be computed by the backend when you initiate payment or exit.
          </Text>
        </View>
      ) : null}

      <PrimaryButton
        title={isPaid ? 'View Payment Receipt' : 'Proceed to Payment'}
        icon={isPaid ? 'checkmark-circle-outline' : 'card-outline'}
        variant={isPaid ? 'success' : 'primary'}
        onPress={handleContinue}
        style={styles.primaryButton}
      />

      <PrimaryButton
        title="Refresh Fee Breakdown"
        icon="refresh-outline"
        variant="outline"
        onPress={handleRefresh}
        disabled={loading}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  totalCard: {
    marginBottom: SPACING.md,
  },
  totalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
  },
  sectionLabel: {
    ...TYPOGRAPHY.label,
  },
  totalAmount: {
    ...TYPOGRAPHY.amount,
    marginVertical: SPACING.xs,
  },
  plateCaption: {
    ...TYPOGRAPHY.caption,
    marginTop: SPACING.xs,
  },
  breakdownCard: {
    marginBottom: SPACING.md,
  },
  infoNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: COLORS.primaryLight,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    marginBottom: SPACING.md,
    gap: SPACING.sm,
  },
  infoNoteText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
    color: COLORS.primaryDark,
    fontWeight: '500',
  },
  primaryButton: {
    marginBottom: SPACING.sm + 4,
  },
});
