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
  }
};

export default config;
