export const DEFAULT_APK_URL =
  "https://github.com/dlccyes/finalyzer/releases/download/android-latest/finalyzer.apk";

export const DEFAULT_UPDATE_MANIFEST_URL =
  "https://github.com/dlccyes/finalyzer/releases/download/android-latest/latest.json";

export interface UpdateCheckResult {
  available: boolean;
  mode: "ota" | "apk";
  currentBuild: number;
  latestBuild: number;
  notes?: string;
  commit?: string;
  bundleUrl?: string;
  apkUrl?: string;
}

export interface UpdateProgress {
  stage: "downloading" | "extracting" | "installing";
  percent: number;
}

export interface UpdaterAdapter {
  getCurrentBuild(): Promise<{ build: number; nativeVersion: number; isOta: boolean }>;
  checkForUpdate(): Promise<UpdateCheckResult>;
  installUpdate(info: UpdateCheckResult, onProgress?: (p: UpdateProgress) => void): Promise<void>;
  notifyAppReady?(): Promise<void>;
}

export interface QuickActionsAdapter {
  consumePending(): Promise<string | null>;
  subscribe(listener: (action: string) => void): () => void;
}

export interface StorageAdapter {
  readRaw(): Promise<string | null>;
  writeRaw(json: string): Promise<void>;
}

export interface SecretStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface PickedBinaryFile {
  name: string;
  bytes: Uint8Array;
}

export interface PickedTextFile {
  name: string;
  text: string;
}

export interface PlatformAdapter {
  storage: StorageAdapter;
  secrets?: SecretStorage;
  saveFile(name: string, content: string, mime?: string): Promise<void>;
  pickTextFile(accept?: string): Promise<PickedTextFile | null>;
  pickBinaryFile(accept?: string): Promise<PickedBinaryFile | null>;
  openExternal(url: string): Promise<void>;
  updater?: UpdaterAdapter;
  quickActions?: QuickActionsAdapter;
  apkUrl?: string;
  isNative: boolean;
}

let currentPlatform: PlatformAdapter | null = null;

export function initPlatform(adapter: PlatformAdapter): void {
  currentPlatform = adapter;
}

export function getPlatform(): PlatformAdapter {
  if (!currentPlatform) {
    throw new Error("Platform not initialized. Call initPlatform() before mounting AppRoot.");
  }
  return currentPlatform;
}
