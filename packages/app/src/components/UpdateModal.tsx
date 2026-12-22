import { useState } from "react";
import { DownloadCloud, Sparkles, X } from "lucide-react";
import { maybeGitHubAutoBackup } from "../data/github";
import { getPlatform, type UpdateCheckResult, type UpdateProgress } from "../platform";
import { useBackHandler } from "../utils/backStack";

interface UpdateModalProps {
  info: UpdateCheckResult;
  onClose: () => void;
}

export function UpdateModal({ info, onClose }: UpdateModalProps) {
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  useBackHandler(() => {
    if (!installing) onClose();
  });

  const handleInstall = async () => {
    const updater = getPlatform().updater;
    if (!updater) return;
    setError(null);
    setInstalling(true);
    setProgress({ stage: "downloading", percent: 0 });
    try {
      await maybeGitHubAutoBackup().catch(() => undefined);
      await updater.installUpdate(info, (p) => setProgress(p));
      // For OTA, WebView reloads automatically; for APK, Android's system update sheet takes over
      if (info.mode === "apk") {
        setInstalling(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
      setInstalling(false);
      setProgress(null);
    }
  };

  const progressLabel = () => {
    if (!progress) return "Preparing…";
    if (progress.stage === "downloading") return `Downloading… ${progress.percent}%`;
    if (progress.stage === "extracting") return "Unpacking update…";
    return info.mode === "ota" ? "Relaunching app…" : "Opening installer…";
  };

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !installing) onClose();
      }}
    >
      <div className="modal-sheet update-dialog" role="dialog" aria-modal="true" aria-label="Update available">
        <div className="modal-header">
          <div className="modal-header-left">
            <span className="update-icon-badge">
              {info.mode === "ota" ? <Sparkles size={18} /> : <DownloadCloud size={18} />}
            </span>
            <div>
              <h3>Update Available</h3>
              <p className="muted-sm">
                Build #{info.currentBuild} → <strong>#{info.latestBuild}</strong>
                {info.commit ? ` (${info.commit.slice(0, 7)})` : ""}
              </p>
            </div>
          </div>
          {!installing && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Later">
              <X size={20} />
            </button>
          )}
        </div>

        <div className="modal-body">
          <div className="update-mode-pill">
            {info.mode === "ota"
              ? "Instant in-app update · relaunches automatically"
              : "Full Android APK update · downloads in-app"}
          </div>

          {info.notes && <p className="update-notes">{info.notes}</p>}

          {error && <div className="alert-error">{error}</div>}

          {installing && (
            <div className="update-progress-wrap">
              <div className="update-progress-top">
                <span>{progressLabel()}</span>
                <span className="mono">{progress?.percent ?? 0}%</span>
              </div>
              <div className="update-progress-track">
                <div
                  className="update-progress-fill"
                  style={{ width: `${Math.max(4, progress?.percent ?? 0)}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={installing}>
            Later
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1 }}
            onClick={() => void handleInstall()}
            disabled={installing}
          >
            {installing ? "Updating…" : "Update Now"}
          </button>
        </div>
      </div>
    </div>
  );
}
