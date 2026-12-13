import { useEffect, useRef } from "react";

type BackHandler = () => boolean;

const handlers: BackHandler[] = [];

export function pushBackHandler(fn: BackHandler): () => void {
  handlers.push(fn);
  return () => {
    const idx = handlers.lastIndexOf(fn);
    if (idx >= 0) handlers.splice(idx, 1);
  };
}

/**
 * Invoked by Android hardware back button.
 * Runs the topmost registered handler (e.g. topmost open modal/picker, then tab history).
 * Returns true if handled, false if app should exit.
 */
export function dispatchHardwareBack(): boolean {
  for (let i = handlers.length - 1; i >= 0; i--) {
    if (handlers[i]()) return true;
  }
  return false;
}

/** Register a back handler while a component/modal is mounted. */
export function useBackHandler(onBack: () => void, active = true): void {
  const ref = useRef(onBack);
  ref.current = onBack;

  useEffect(() => {
    if (!active) return;
    return pushBackHandler(() => {
      ref.current();
      return true;
    });
  }, [active]);
}
