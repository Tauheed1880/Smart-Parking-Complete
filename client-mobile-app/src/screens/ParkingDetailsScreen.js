import React, { useEffect, useState } from 'react';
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
  formatDuration,
  formatVehicleType,
  lookupFromQrPayload,
  refreshParkingSession,
} from '../services/parkingApi';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '../theme/theme';

export default function ParkingDetailsScreen({ route, navigation }) {
  const scannedId = route.params?.scannedId ?? null;
  const initialSession = route.params?.session || null;

  const [session, setSession] = useState(initialSession || {});
  const [loading, setLoading] = useState(!initialSession && Boolean(scannedId));
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    if (initialSession || !scannedId) return;

    (async () => {
      setLoading(true);
      setErrorMessage('');
      try {
        const fetched = await lookupFromQrPayload(scannedId);
        if (!cancelled) {
          setSession(fetched);
        }
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(error.message);
          showErrorAlert('Lookup Failed', error.message);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialSession, scannedId]);

  const isInside = String(session.parkingStatus || '').trim().toLowerCase() === 'inside';
  const exitDisplay = session.exitTime
    ? session.exitTime
    : isInside
      ? 'Still Parked (Pending Exit)'
      : 'Not available';

  async function handleRefresh() {
    setErrorMessage('');
    setLoading(true);
    try {
      const updated = session.plateNumber || session.feeId
        ? await refreshParkingSession({
            plateNumber: session.plateNumber,
            feeId: session.feeId,
          })
        : await lookupFromQrPayload(scannedId);
      setSession({
        ...updated,
        sessionId: updated.sessionId || session.sessionId || null,
      });
    } catch (error) {
      setErrorMessage(error.message);
      showErrorAlert('Refresh Failed', error.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <ScreenContainer>
      <LoadingOverlay visible={loading} message="Fetching parking details..." />

      <ErrorBanner message={errorMessage} onDismiss={() => setErrorMessage('')} />

      <Card style={styles.plateCard}>
        <View style={styles.plateTopRow}>
          <View style={styles.plateBadge}>
            <Ionicons name="car-sport" size={22} color={COLORS.primary} />
            <Text style={styles.plateText}>
              {session.plateNumber || scannedId || 'Unknown'}
            </Text>
          </View>
          <StatusBadge status={session.parkingStatus || 'Inside'} />
        </View>

        {session.assignedSlot ? (
          <View style={styles.slotPill}>
            <Ionicons name="location-outline" size={16} color={COLORS.primaryDark} />
            <Text style={styles.slotText}>Assigned Slot: {session.assignedSlot}</Text>
          </View>
        ) : null}
      </Card>

      <Card style={styles.detailsCard}>
        <Text style={styles.sectionLabel}>Session Details</Text>
        {session.sessionId ? (
          <InfoRow
            icon="qr-code-outline"
            label="Session ID"
            value={String(session.sessionId)}
          />
        ) : null}
        {scannedId ? (
          <InfoRow
            icon="qr-code-outline"
            label="Scanned ID"
            value={String(scannedId)}
          />
        ) : null}
        <InfoRow
          icon="car-outline"
          label="Vehicle Type"
          value={formatVehicleType(session.vehicleType)}
        />
        <InfoRow
          icon="log-in-outline"
          label="Entry Time"
          value={session.entryTime || 'Not available'}
        />
        <InfoRow
          icon="log-out-outline"
          label="Exit Time"
          value={exitDisplay}
        />
        <InfoRow
          icon="time-outline"
          label="Duration"
          value={formatDuration(session.durationMinutes)}
          highlight
          isLast={!session.province}
        />
        {session.province ? (
          <InfoRow
            icon="map-outline"
            label="Province"
            value={session.province}
            isLast
          />
        ) : null}
      </Card>

      <PrimaryButton
        title="View Fee Details"
        icon="receipt-outline"
        onPress={() => navigation.navigate('FeeDetails', { session })}
        disabled={loading || (!session.plateNumber && !session.feeId)}
        style={styles.primaryButton}
      />

      <PrimaryButton
        title="Refresh Session"
        icon="refresh-outline"
        variant="outline"
        onPress={handleRefresh}
        disabled={loading}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  plateCard: {
    marginBottom: SPACING.md,
  },
  plateTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  plateBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    flexShrink: 1,
  },
  plateText: {
    ...TYPOGRAPHY.h2,
    letterSpacing: 0.8,
  },
  slotPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: COLORS.primaryLight,
    paddingHorizontal: SPACING.sm + 4,
    paddingVertical: SPACING.xs + 2,
    borderRadius: RADIUS.sm,
    marginTop: SPACING.md,
    gap: 6,
  },
  slotText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.primaryDark,
  },
  detailsCard: {
    marginBottom: SPACING.lg,
  },
  sectionLabel: {
    ...TYPOGRAPHY.label,
    marginBottom: SPACING.xs,
  },
  primaryButton: {
    marginBottom: SPACING.sm + 4,
  },
});
