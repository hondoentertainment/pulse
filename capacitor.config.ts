import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.pulse.nightlife',
  appName: 'Pulse',
  webDir: 'dist',
  backgroundColor: '#0a0a0d',
  server: {
    androidScheme: 'https',
    iosScheme: 'https',
  },
  ios: {
    scheme: 'Pulse',
    contentInset: 'never',
    backgroundColor: '#0a0a0d',
    allowsLinkPreview: false,
    preferredContentMode: 'mobile',
    scrollEnabled: true,
    limitsNavigationsToAppBoundDomains: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: false,
      backgroundColor: '#0a0a0d',
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
      splashFullScreen: true,
      splashImmersive: true,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0a0a0d',
      overlaysWebView: true,
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
    Preferences: {
      group: 'group.com.pulse.nightlife.shared',
    },
    Geolocation: {
      // iOS usage strings live in ios/App/App/Info.plist.template
    },
  },
};

export default config;
