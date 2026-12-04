import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.stashbox.radio',
  appName: 'Stashbox Radio',
  webDir: 'dist',
  backgroundColor: '#0b0b0d',
  ios: {
    contentInset: 'never',
    scheme: 'Stashbox Radio'
  },
  android: {
    backgroundColor: '#0b0b0d'
  },
  experimental: {
    ios: {
      spm: {
        // Traits need Swift tools 6.1+.
        swiftToolsVersion: '6.1',
        // Google Analytics (Firebase) without the advertising ID (IDFA), so
        // the app never needs Apple's tracking (ATT) prompt.
        packageTraits: {
          '@capacitor-firebase/analytics': ['AnalyticsWithoutAdIdSupport']
        },
        // Avoids a SwiftPM package identity clash with firebase-ios-sdk.
        packageOptions: {
          '@capacitor-firebase/analytics': { symlink: true }
        }
      }
    }
  }
};

export default config;
