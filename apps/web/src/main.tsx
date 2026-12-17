import "@finalyzer/app/styles.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { AppRoot, DEFAULT_APK_URL, initPlatform, type PickedBinaryFile, type PickedTextFile } from "@finalyzer/app";

const DB_NAME = "finalyzer-idb";
const STORE_NAME = "kv";
const DB_KEY = "finalyzer-db";

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key: string): Promise<string | null> {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return localStorage.getItem(key);
  }
}

async function idbSet(key: string, value: string): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    localStorage.setItem(key, value);
  }
}

function pickFileInput(accept?: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    if (accept) input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

initPlatform({
  storage: {
    readRaw: () => idbGet(DB_KEY),
    writeRaw: (json) => idbSet(DB_KEY, json),
  },
  saveFile: async (name, content, mime = "application/json") => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  pickTextFile: async (accept): Promise<PickedTextFile | null> => {
    const file = await pickFileInput(accept);
    if (!file) return null;
    return { name: file.name, text: await file.text() };
  },
  pickBinaryFile: async (accept): Promise<PickedBinaryFile | null> => {
    const file = await pickFileInput(accept);
    if (!file) return null;
    const buf = await file.arrayBuffer();
    return { name: file.name, bytes: new Uint8Array(buf) };
  },
  openExternal: async (url) => {
    window.open(url, "_blank", "noopener,noreferrer");
  },
  apkUrl: (import.meta.env.VITE_APK_URL as string | undefined) || DEFAULT_APK_URL,
  isNative: false,
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppRoot />
  </React.StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("./sw.js").catch(() => undefined);
  });
}
