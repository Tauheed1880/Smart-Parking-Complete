import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import Card from '../components/Card';
import { ErrorBanner, showErrorAlert } from '../components/ErrorAlert';
import LoadingOverlay from '../components/LoadingOverlay';
import PrimaryButton from '../components/PrimaryButton';
import { lookupFromQrPayload, parseQrPayload } from '../services/parkingApi';
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '../theme/theme';

export default function QRScannerScreen({ navigation }) {
  const isFocused = useIsFocused();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  // Synchronous ref lock prevents duplicate scans across rapid camera frames
  const scanLockRef = useRef(false);

  const resetScanner = useCallback(() => {
    scanLockRef.current = false;
    setScanned(false);
    setErrorMessage('');
  }, []);

  useEffect(() => {
    if (permission && permission.status === 'undetermined' && permission.canAskAgain) {
      requestPermission();
    }
  }, [permission, requestPermission]);

  useEffect(() => {
    if (isFocused) {
      scanLockRef.current = false;
      setScanned(false);
    }
  }, [isFocused]);

  async function handleGrantPermission() {
    if (permission && permission.canAskAgain === false) {
      await Linking.openSettings();
      return;
    }
    await requestPermission();
  }

  async function handleBarCodeScanned(result) {
    if (scanLockRef.current || scanned || loading) return;

    const rawData = result?.data;
    if (!rawData) return;

    scanLockRef.current = true;
    setScanned(true);
    setErrorMessage('');
    setLoading(true);

    try {
      const parsedPayload = parseQrPayload(rawData);
      const session = await lookupFromQrPayload(rawData);
      navigation.replace('ParkingDetails', {
        scannedId: parsedPayload.qrToken ? null : parsedPayload.scannedId,
        session,
      });
    } catch (error) {
      const message = error?.message || 'Unable to process the scanned QR code.';
      setErrorMessage(message);
      showErrorAlert('QR Lookup Failed', message, resetScanner);
    } finally {
      setLoading(false);
    }
  }

  if (!permission) {
    return (
      <SafeAreaView style={styles.permissionSafeArea} edges={['left', 'right', 'bottom']}>
        <StatusBar barStyle="dark-content" backgroundColor={COLORS.background} />
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.checkingText}>Checking camera permission...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!permission.granted) {
    const permanentlyDenied = permission.canAskAgain === false;

    return (
      <SafeAreaView style={styles.permissionSafeArea} edges={['left', 'right', 'bottom']}>
        <StatusBar barStyle="dark-content" backgroundColor={COLORS.background} />
        <View style={styles.permissionContainer}>
          <Card style={styles.permissionCard}>
            <View style={styles.permissionIcon}>
              <Ionicons name="camera-outline" size={40} color={COLORS.primary} />
            </View>
            <Text style={styles.permissionTitle}>Camera Permission Required</Text>
            <Text style={styles.permissionText}>
              {permanentlyDenied
                ? 'Camera permission is disabled in your device settings. Tap below to enable camera access for QR scanning.'
                : 'We need your permission to use the camera so you can scan your Smart Parking QR code.'}
            </Text>

            <PrimaryButton
              title="Grant Camera Permission"
              icon={permanentlyDenied ? 'settings-outline' : 'camera-outline'}
              onPress={handleGrantPermission}
              style={styles.permissionButton}
            />

            <PrimaryButton
              title="Enter Vehicle Number Instead"
              icon="keypad-outline"
              variant="outline"
              onPress={() => navigation.replace('VehicleInput')}
              style={styles.fullWidthButton}
            />
          </Card>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <StatusBar barStyle="light-content" backgroundColor="#000" />

      {isFocused ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torchEnabled}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
        />
      ) : null}

      <View
        style={[
          StyleSheet.absoluteFill,
          {
            justifyContent: 'center',
            alignItems: 'center',
            backgroundColor: 'transparent',
          },
        ]}
        pointerEvents="box-none"
      >
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={22} color={COLORS.white} />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.torchButton}
          onPress={() => setTorchEnabled((prev) => !prev)}
          accessibilityLabel="Toggle flashlight"
        >
          <Ionicons
            name={torchEnabled ? 'flash' : 'flash-off'}
            size={22}
            color={COLORS.white}
          />
        </TouchableOpacity>

        {errorMessage ? (
          <View style={styles.errorOverlay}>
            <ErrorBanner message={errorMessage} onDismiss={() => setErrorMessage('')} />
          </View>
        ) : null}

        <View style={styles.scannerSquare} pointerEvents="none" />

        <Text style={styles.helperText} pointerEvents="none">
          {scanned ? 'QR code captured' : 'Align the parking QR code inside the square'}
        </Text>

        <View style={styles.bottomActions} pointerEvents="box-none">
          {scanned && !loading ? (
            <PrimaryButton
              title="Scan Again"
              icon="scan-outline"
              onPress={resetScanner}
            />
          ) : null}

          <PrimaryButton
            title="Enter Vehicle Number Manually"
            icon="keypad-outline"
            variant="outline"
            onPress={() => navigation.replace('VehicleInput')}
            disabled={loading}
            style={styles.manualButton}
          />
        </View>
      </View>

      {loading ? (
        <LoadingOverlay visible message="Reading QR code & fetching details..." />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  permissionSafeArea: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.lg,
  },
  checkingText: {
    ...TYPOGRAPHY.bodyBold,
    marginTop: SPACING.md,
    textAlign: 'center',
  },
  permissionContainer: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  permissionCard: {
    alignItems: 'center',
    paddingVertical: SPACING.xl,
  },
  permissionIcon: {
    width: 80,
    height: 80,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.md,
  },
  permissionTitle: {
    ...TYPOGRAPHY.h2,
    textAlign: 'center',
    marginBottom: SPACING.xs,
  },
  permissionText: {
    ...TYPOGRAPHY.body,
    textAlign: 'center',
    marginBottom: SPACING.lg,
  },
  permissionButton: {
    width: '100%',
    marginBottom: SPACING.sm + 4,
  },
  fullWidthButton: {
    width: '100%',
  },
  backButton: {
    position: 'absolute',
    top: 50,
    left: 20,
    width: 44,
    height: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  torchButton: {
    position: 'absolute',
    top: 50,
    right: 20,
    width: 44,
    height: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorOverlay: {
    position: 'absolute',
    top: 106,
    left: SPACING.md,
    right: SPACING.md,
    zIndex: 10,
  },
  scannerSquare: {
    width: 250,
    height: 250,
    borderRadius: RADIUS.lg,
    borderWidth: 3,
    borderColor: COLORS.white,
    backgroundColor: 'transparent',
  },
  helperText: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: '600',
    marginTop: SPACING.md,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 3,
    borderRadius: RADIUS.pill,
    overflow: 'hidden',
    textAlign: 'center',
  },
  bottomActions: {
    position: 'absolute',
    bottom: SPACING.xl,
    left: SPACING.md,
    right: SPACING.md,
    gap: SPACING.sm + 4,
    backgroundColor: 'transparent',
  },
  manualButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
  },
});
