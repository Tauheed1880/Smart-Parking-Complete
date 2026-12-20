import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import FeeDetailsScreen from './src/screens/FeeDetailsScreen';
import HomeScreen from './src/screens/HomeScreen';
import ParkingDetailsScreen from './src/screens/ParkingDetailsScreen';
import PaymentScreen from './src/screens/PaymentScreen';
import PaymentStatusScreen from './src/screens/PaymentStatusScreen';
import QRScannerScreen from './src/screens/QRScannerScreen';
import VehicleInputScreen from './src/screens/VehicleInputScreen';
import { COLORS } from './src/theme/theme';

const Stack = createNativeStackNavigator();

export default function App() {
  return (
    <SafeAreaProvider>
      <NavigationContainer>
        <Stack.Navigator
          initialRouteName="Home"
          screenOptions={{
            headerStyle: { backgroundColor: COLORS.surface },
            headerTintColor: COLORS.text,
            headerTitleStyle: { fontWeight: '700', fontSize: 17 },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: COLORS.background },
            animation: 'slide_from_right',
          }}
        >
          <Stack.Screen
            name="Home"
            component={HomeScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="VehicleInput"
            component={VehicleInputScreen}
            options={{ title: 'Enter Vehicle Number' }}
          />
          <Stack.Screen
            name="QRScanner"
            component={QRScannerScreen}
            options={{
              title: 'Scan QR Code',
              headerShown: false,
              contentStyle: { backgroundColor: '#000' },
            }}
          />
          <Stack.Screen
            name="ParkingDetails"
            component={ParkingDetailsScreen}
            options={{ title: 'Parking Details' }}
          />
          <Stack.Screen
            name="FeeDetails"
            component={FeeDetailsScreen}
            options={{ title: 'Fee Details' }}
          />
          <Stack.Screen
            name="Payment"
            component={PaymentScreen}
            options={{ title: 'Payment' }}
          />
          <Stack.Screen
            name="PaymentStatus"
            component={PaymentStatusScreen}
            options={{ title: 'Payment Status', headerBackVisible: false }}
          />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}
