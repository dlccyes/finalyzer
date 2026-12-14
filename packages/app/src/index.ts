export { AppRoot } from "./AppRoot";
export { initPlatform, getPlatform, DEFAULT_APK_URL, DEFAULT_UPDATE_MANIFEST_URL } from "./platform";
export type {
  PlatformAdapter,
  StorageAdapter,
  SecretStorage,
  PickedBinaryFile,
  PickedTextFile,
  UpdaterAdapter,
  UpdateCheckResult,
  UpdateProgress,
  QuickActionsAdapter,
} from "./platform";
export * from "./data/db";
export * from "./data/github";
export * from "./data/importExport";
export { dispatchHardwareBack } from "./utils/backStack";
