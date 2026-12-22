import "@finalyzer/app/styles.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { App as CapApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Preferences } from "@capacitor/preferences";
import { Share } from "@capacitor/share";
import { FilePicker } from "@capawesome/capacitor-file-picker";
import {
  AppRoot,
  DEFAULT_APK_URL,
  DEFAULT_UPDATE_MANIFEST_URL,
  dispatchHardwareBack,
  initPlatform,
  maybeGitHubAutoBackup,
  type UpdateCheckResult,
  type UpdateProgress,
} from "@finalyzer/app";

interface AppUpdaterNativePlugin {
  getInstalledInfo(): Promise<{ build: number; nativeVersion: number; isOta: boolean }>;
  notifyAppReady(): Promise<void>;
  consumePendingQuickAction(): Promise<{ action: string | null }>;
  checkUpdate(opts: { manifestUrl: string }): Promise<UpdateCheckResult>;
  applyOtaUpdate(opts: { url: string; build: number }): Promise<void>;
  downloadAndInstallApk(opts: { url: string }): Promise<void>;
  addListener(
    eventName: "updateProgress",
    listenerFunc: (p: UpdateProgress) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "quickAction",
    listenerFunc: (e: { action: string }) => void,
  ): Promise<PluginListenerHandle>;
}

const AppUpdater = registerPlugin<AppUpdaterNativePlugin>("AppUpdater");

const DB_PATH = "finalyzer-db.json";
const DB_TMP_PATH = "finalyzer-db.json.tmp";
const isNative = Capacitor.isNativePlatform();
let writeQueue: Promise<void> = Promise.resolve();

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.includes(",") ? b64.split(",").pop()! : b64;
  const bin = atob(clean.replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
}

initPlatform({
  storage: {
    readRaw: async () => {
      await writeQueue.catch(() => undefined);
      if (isNative) {
        try {
          const r = await Filesystem.readFile({
            path: DB_PATH,
            directory: Directory.Data,
            encoding: Encoding.UTF8,
          });
          return r.data as string;
        } catch {
          return null;
        }
      }
      return localStorage.getItem(DB_PATH);
    },
    writeRaw: (json) => {
      const next = writeQueue
        .catch(() => undefined)
        .then(async () => {
          if (isNative) {
            try {
              await Filesystem.writeFile({
                path: DB_TMP_PATH,
                data: json,
                directory: Directory.Data,
                encoding: Encoding.UTF8,
              });
              await Filesystem.rename({
                from: DB_TMP_PATH,
                to: DB_PATH,
                directory: Directory.Data,
                toDirectory: Directory.Data,
              });
            } catch {
              await Filesystem.writeFile({
                path: DB_PATH,
                data: json,
                directory: Directory.Data,
                encoding: Encoding.UTF8,
              });
            }
          } else {
            localStorage.setItem(DB_PATH, json);
          }
        });
      writeQueue = next;
      return next;
    },
  },
  secrets: {
    get: async (key) => (await Preferences.get({ key })).value,
    set: async (key, value) => {
      await Preferences.set({ key, value });
    },
    remove: async (key) => {
      await Preferences.remove({ key });
    },
  },
  saveFile: async (name, content, mime = "application/json") => {
    if (isNative) {
      await Filesystem.writeFile({
        path: name,
        data: content,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      const uriRes = await Filesystem.getUri({ path: name, directory: Directory.Documents });
      try {
        await Share.share({ title: name, url: uriRes.uri, dialogTitle: "Save backup" });
      } catch {
        // User dismissed share sheet; file is saved in Documents
      }
    } else {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }
  },
  pickTextFile: async () => {
    const res = await FilePicker.pickFiles({
      types: ["application/json", "text/*", "*/*"],
      limit: 1,
      readData: true,
    });
    const file = res.files[0];
    if (!file) return null;
    if (file.data) {
      return { name: file.name ?? "backup.json", text: bytesToUtf8(base64ToBytes(file.data)) };
    }
    if (file.path) {
      const r = await Filesystem.readFile({ path: file.path, encoding: Encoding.UTF8 });
      return { name: file.name ?? "backup.json", text: r.data as string };
    }
    return null;
  },
  pickBinaryFile: async () => {
    const res = await FilePicker.pickFiles({
      types: ["application/octet-stream", "*/*"],
      limit: 1,
      readData: true,
    });
    const file = res.files[0];
    if (!file) return null;
    if (file.data) {
      return { name: file.name ?? "backup.mmbak", bytes: base64ToBytes(file.data) };
    }
    if (file.path) {
      const r = await Filesystem.readFile({ path: file.path });
      return { name: file.name ?? "backup.mmbak", bytes: base64ToBytes(r.data as string) };
    }
    return null;
  },
  openExternal: (url) => Browser.open({ url }),
  updater: isNative
    ? {
        getCurrentBuild: () => AppUpdater.getInstalledInfo(),
        notifyAppReady: () => AppUpdater.notifyAppReady(),
        checkForUpdate: () => {
          const base =
            (import.meta.env.VITE_UPDATE_MANIFEST_URL as string | undefined) ||
            DEFAULT_UPDATE_MANIFEST_URL;
          const sep = base.includes("?") ? "&" : "?";
          return AppUpdater.checkUpdate({
            manifestUrl: `${base}${sep}t=${Date.now()}`,
          });
        },
        installUpdate: async (info, onProgress) => {
          const handle = onProgress
            ? await AppUpdater.addListener("updateProgress", onProgress)
            : null;
          try {
            if (info.mode === "ota" && info.bundleUrl) {
              await AppUpdater.applyOtaUpdate({ url: info.bundleUrl, build: info.latestBuild });
            } else {
              const apk = info.apkUrl || DEFAULT_APK_URL;
              await AppUpdater.downloadAndInstallApk({ url: apk });
            }
          } finally {
            await handle?.remove();
          }
        },
      }
    : undefined,
  quickActions: isNative
    ? {
        consumePending: async () => {
          const res = await AppUpdater.consumePendingQuickAction();
          return res?.action ?? null;
        },
        subscribe: (listener) => {
          let active = true;
          let handle: PluginListenerHandle | null = null;
          void AppUpdater.addListener("quickAction", (e) => {
            if (active && e?.action) listener(e.action);
          }).then((h) => {
            if (!active) {
              void h.remove();
            } else {
              handle = h;
            }
          });
          return () => {
            active = false;
            void handle?.remove();
          };
        },
      }
    : undefined,
  apkUrl: (import.meta.env.VITE_APK_URL as string | undefined) || DEFAULT_APK_URL,
  isNative,
});

CapApp.addListener("backButton", () => {
  if (!dispatchHardwareBack()) {
    void CapApp.exitApp();
  }
});

CapApp.addListener("appStateChange", () => {
  void maybeGitHubAutoBackup();
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppRoot />
  </React.StrictMode>,
);
