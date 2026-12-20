# Smart Parking Client Mobile App (Expo / React Native)

Frontend-only React Native (Expo) mobile client for the Smart Parking Management System FastAPI backend.

## Folder Structure

```text
client-mobile-app/
├── App.js                        # Root navigation stack + SafeAreaProvider
├── app.json                      # Expo config + camera permission plugin
├── package.json
└── src/
    ├── config.js                 # FastAPI Base URL & request config
    ├── theme/
    │   └── theme.js              # Centralized colors, typography, spacing, shadows
    ├── services/
    │   └── parkingApi.js         # FastAPI client (no local DB or local fee calculations)
    ├── components/
    │   ├── Card.js               # Rounded card container
    │   ├── ErrorAlert.js         # Inline ErrorBanner + Alert helper
    │   ├── InfoRow.js            # Key/value detail row
    │   ├── LoadingOverlay.js     # Full-screen smooth loading spinner
    │   ├── PrimaryButton.js      # Styled action button with spinner support
    │   ├── ScreenContainer.js    # SafeAreaView + KeyboardAvoidingView + ScrollView
    │   └── StatusBadge.js        # Status pill (Paid, Unpaid, Success, Pending, Failed)
    └── screens/
        ├── HomeScreen.js
        ├── VehicleInputScreen.js
        ├── QRScannerScreen.js
        ├── ParkingDetailsScreen.js
        ├── FeeDetailsScreen.js
        ├── PaymentScreen.js
        └── PaymentStatusScreen.js
```

## Setup & Running

1. **Start the FastAPI backend** (from the backend folder) on all network interfaces so your phone/emulator can reach it:

   ```powershell
   .\venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```

2. **Set your FastAPI Base URL** in `src/config.js`:
   - **Android Emulator:** `http://10.0.2.2:8000` (default)
   - **Physical Phone (Expo Go):** `http://<YOUR_PC_LAN_IP>:8000` (run `ipconfig` to find your IPv4 address)
   - **iOS Simulator / Web:** `http://127.0.0.1:8000`

3. **Start the Expo app**:

   ```powershell
   cd client-mobile-app
   npm start
   ```

   Scan the QR code with the **Expo Go** app on Android or iOS, or press `a` for Android Emulator / `w` for Web.
