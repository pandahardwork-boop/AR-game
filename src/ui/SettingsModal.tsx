import { X, Volume2, VolumeX, Smartphone, Camera, Crosshair } from 'lucide-react';
import type { GameSettings } from '../game/types';

interface SettingsModalProps {
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
  onClose: () => void;
}

export function SettingsModal({ settings, onChange, onClose }: SettingsModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className="w-full max-w-md bg-[#111822] border border-white/14 rounded-2xl p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between pb-4 border-b border-white/10">
          <h2 className="font-display font-semibold text-lg tracking-wide text-white">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          {/* Volume */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label
                htmlFor="rr-volume"
                className="flex items-center gap-2 text-sm text-slate-200 font-medium"
              >
                {settings.muted || settings.volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-slate-400" />
                ) : (
                  <Volume2 className="w-4 h-4 text-[#38BDF8]" />
                )}
                <span>Sound Volume</span>
              </label>
              <span className="font-mono text-xs text-slate-300 tabular-nums">
                {settings.muted ? 'MUTED' : `${Math.round(settings.volume * 100)}%`}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <input
                id="rr-volume"
                type="range"
                min={0}
                max={100}
                value={Math.round(settings.volume * 100)}
                onChange={(e) => {
                  const val = Number(e.target.value) / 100;
                  onChange({ ...settings, volume: val, muted: val === 0 });
                }}
                className="w-full accent-[#EA6A24] cursor-pointer"
              />
              <button
                type="button"
                onClick={() => onChange({ ...settings, muted: !settings.muted })}
                className="px-3 py-1.5 rounded-lg border border-white/14 bg-white/[0.05] hover:bg-white/10 text-xs font-medium text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {settings.muted ? 'Unmute' : 'Mute'}
              </button>
            </div>
          </div>

          {/* Aim Sensitivity */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label
                htmlFor="rr-sens"
                className="flex items-center gap-2 text-sm text-slate-200 font-medium"
              >
                <Crosshair className="w-4 h-4 text-[#38BDF8]" />
                <span>Aim Sensitivity</span>
              </label>
              <span className="font-mono text-xs text-slate-300 tabular-nums">
                {settings.aimSensitivity.toFixed(1)}x
              </span>
            </div>
            <input
              id="rr-sens"
              type="range"
              min={5}
              max={20}
              value={Math.round(settings.aimSensitivity * 10)}
              onChange={(e) =>
                onChange({ ...settings, aimSensitivity: Number(e.target.value) / 10 })
              }
              className="w-full accent-[#38BDF8] cursor-pointer"
            />
          </div>

          {/* Vibration */}
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-2.5 text-sm text-slate-200 font-medium">
              <Smartphone className="w-4 h-4 text-[#38BDF8]" />
              <span>Vibration Feedback</span>
            </div>
            <button
              type="button"
              onClick={() => onChange({ ...settings, vibration: !settings.vibration })}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                settings.vibration
                  ? 'bg-[#EA6A24] text-white'
                  : 'bg-white/10 text-slate-300 hover:bg-white/15'
              }`}
            >
              {settings.vibration ? 'On' : 'Off'}
            </button>
          </div>

          {/* Rear Camera Feed */}
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-2.5 text-sm text-slate-200 font-medium">
              <Camera className="w-4 h-4 text-[#38BDF8]" />
              <span>Live Rear Camera</span>
            </div>
            <button
              type="button"
              onClick={() => onChange({ ...settings, preferCamera: !settings.preferCamera })}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                settings.preferCamera
                  ? 'bg-[#0284C7] text-white'
                  : 'bg-white/10 text-slate-300 hover:bg-white/15'
              }`}
            >
              {settings.preferCamera ? 'Enabled' : 'Room Preview'}
            </button>
          </div>

          {/* Debug Target Overlay */}
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-2.5 text-sm text-slate-200 font-medium">
              <Crosshair className="w-4 h-4 text-amber-400" />
              <span>Target Debug Score</span>
            </div>
            <button
              type="button"
              onClick={() => onChange({ ...settings, debugOverlay: !settings.debugOverlay })}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                settings.debugOverlay
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-white/10 text-slate-300 hover:bg-white/15'
              }`}
            >
              {settings.debugOverlay ? 'On' : 'Off'}
            </button>
          </div>
        </div>

        <div className="mt-7 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
