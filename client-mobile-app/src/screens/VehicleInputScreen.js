import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Card from '../components/Card';
import { ErrorBanner, showErrorAlert } from '../components/ErrorAlert';
import LoadingOverlay from '../components/LoadingOverlay';
import PrimaryButton from '../components/PrimaryButton';
import ScreenContainer from '../components/ScreenContainer';
import { lookupVehicleByPlate, normalizePlate } from '../services/parkingApi';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '../theme/theme';

export default function VehicleInputScreen({ navigation }) {
  const [plateNumber, setPlateNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  async function handleLookup() {
    const cleaned = normalizePlate(plateNumber);
    if (!cleaned) {
      const msg = 'Please enter your vehicle registration number (e.g. ABC-123).';
      setErrorMessage(msg);
      showErrorAlert('Missing Vehicle Number', msg);
      return;
    }

    setErrorMessage('');
    setLoading(true);
    try {
      const session = await lookupVehicleByPlate(cleaned);
      navigation.navigate('ParkingDetails', { session });
    } catch (error) {
      setErrorMessage(error.message);
      showErrorAlert('Lookup Failed', error.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <ScreenContainer>
      <LoadingOverlay visible={loading} message="Fetching parking session..." />

      <View style={styles.header}>
        <Text style={styles.title}>Enter Vehicle Number</Text>
        <Text style={styles.subtitle}>
          Type the license plate number exactly as detected at entry to view your parking details.
        </Text>
      </View>

      <ErrorBanner message={errorMessage} onDismiss={() => setErrorMessage('')} />

      <Card>
        <Text style={styles.inputLabel}>Registration / Plate Number</Text>
        <View style={styles.inputWrapper}>
          <Ionicons name="car-outline" size={22} color={COLORS.primary} style={styles.inputIcon} />
          <TextInput
            value={plateNumber}
            onChangeText={(text) => {
              setPlateNumber(text.toUpperCase());
              if (errorMessage) setErrorMessage('');
            }}
            placeholder="e.g. ABC-123"
            placeholderTextColor={COLORS.textMuted}
            autoCapitalize="characters"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={handleLookup}
            style={styles.input}
            editable={!loading}
          />
          {plateNumber.length > 0 ? (
            <TouchableOpacity
              onPress={() => setPlateNumber('')}
              hitSlop={8}
              accessibilityLabel="Clear vehicle number"
            >
              <Ionicons name="close-circle" size={20} color={COLORS.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>

        <Text style={styles.helperText}>
          Matches records directly from the Smart Parking backend server.
        </Text>

        <PrimaryButton
          title="Find Parking Details"
          icon="search-outline"
          onPress={handleLookup}
          loading={loading}
          style={styles.submitButton}
        />

        <PrimaryButton
          title="Use QR Scanner Instead"
          icon="qr-code-outline"
          variant="outline"
          onPress={() => navigation.navigate('QRScanner')}
          disabled={loading}
        />
      </Card>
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
  inputLabel: {
    ...TYPOGRAPHY.label,
    marginBottom: SPACING.sm,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    minHeight: 56,
  },
  inputIcon: {
    marginRight: SPACING.sm,
  },
  input: {
    flex: 1,
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.text,
    letterSpacing: 1,
    paddingVertical: SPACING.sm,
  },
  helperText: {
    ...TYPOGRAPHY.caption,
    marginTop: SPACING.sm,
    marginBottom: SPACING.lg,
  },
  submitButton: {
    marginBottom: SPACING.sm + 4,
  },
});
