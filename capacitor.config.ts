import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.litetavern.app',
  appName: 'LiteTavern',
  webDir: 'dist',
  backgroundColor: '#0e0f12',
  android: {
    backgroundColor: '#0e0f12',
    allowMixedContent: false,
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
