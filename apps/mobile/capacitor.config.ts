import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "net.approximator.finalyzer",
  appName: "Finalyzer",
  webDir: "dist",
  android: {
    allowMixedContent: true,
  },
};

export default config;
