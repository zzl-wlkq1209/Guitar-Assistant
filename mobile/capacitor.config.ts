import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.zelinzhou.guitarmetronome",
  appName: "Guitar Metronome",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
};

export default config;
