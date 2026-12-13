import "@finalyzer/app/styles.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { App as CapApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Preferences } from "@capacitor/preferences";
import { Share } from "@capacitor/share";
import { FilePicker } from "@capawesome/capacitor-file-picker";
import { AppRoot, DEFAULT_APK_URL, dispatchHardwareBack, initPlatform } from "@finalyzer/app";

const DB_PATH = "finalyzer-db.json";
const isNative = Capacitor.isNativePlatform();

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
    writeRaw: async (json) => {
      if (isNative) {
        await Filesystem.writeFile({
          path: DB_PATH,
          data: json,
          directory: Directory.Data,
          encoding: Encoding.UTF8,
        });
      } else {
        localStorage.setItem(DB_PATH, json);
      }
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
  apkUrl: (import.meta.env.VITE_APK_URL as string | undefined) || DEFAULT_APK_URL,
  isNative,
});

CapApp.addListener("backButton", () => {
  if (!dispatchHardwareBack()) {
    void CapApp.exitApp();
  }
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppRoot />
  </React.StrictMode>,
);
