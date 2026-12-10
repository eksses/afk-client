import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Wraps the same React PWA into an Android and iOS app.
 *
 *   npm run build --workspace client
 *   cd mobile && npx cap add android && npx cap sync
 *   npx cap open android     (or `npx cap run android`)
 *
 * Point server.url at your own API when testing on a real phone; leave it out
 * for a store build that talks to the production cloud server.
 */
const config: CapacitorConfig = {
  appId: 'app.afkstudio.mobile',
  appName: 'AFK Studio',
  webDir: '../client/dist',
  bundledWebRuntime: false,
  android: {
    allowMixedContent: false,
    backgroundColor: '#fafafa'
  },
  ios: {
    contentInset: 'always',
    backgroundColor: '#fafafa'
  },
  server: {
    androidScheme: 'https',
    // During local testing uncomment the next line to load the Vite dev server:
    // url: 'http://10.0.2.2:5173', cleartext: true
    cleartext: false
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert']
    },
    Haptics: {},
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#fafafa'
    },
    SplashScreen: {
      backgroundColor: '#fafafa',
      showSpinner: false,
      launchAutoHide: true,
      androidScaleType: 'CENTER_CROP'
    }
  }
};

export default config;
