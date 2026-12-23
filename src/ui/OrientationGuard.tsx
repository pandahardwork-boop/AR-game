import { useEffect, useState } from 'react';
import { RotateCw, Maximize2 } from 'lucide-react';

export async function requestLandscapeFullscreen(): Promise<void> {
  try {
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      }
    }
  } catch {
    // Fullscreen can be blocked in iframes
  }

  try {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (mode: string) => Promise<void>;
    };
    if (orientation && typeof orientation.lock === 'function') {
      await orientation.lock('landscape');
    }
  } catch {
    // Orientation lock only succeeds in fullscreen / installed PWA
  }
}

interface OrientationGuardProps {
  onForceRotatedChange: (forceRotated: boolean) => void;
}

/**
 * Prompts portrait phone users to rotate sideways into fullscreen landscape.
 * If auto-rotate is off, "Play Sideways (90°)" rotates the entire game UI & controls sideways.
 */
export function OrientationGuard({ onForceRotatedChange }: OrientationGuardProps) {
  const [isPortraitMobile, setIsPortraitMobile] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const check = () => {
      const portrait = window.innerHeight > window.innerWidth;
      const narrowOrTouch =
        window.innerWidth < 700 || window.matchMedia('(pointer: coarse)').matches;
      setIsPortraitMobile(portrait && narrowOrTouch);
      if (!portrait) {
        setDismissed(false);
        onForceRotatedChange(false);
      }
    };

    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, [onForceRotatedChange]);

  if (!isPortraitMobile || dismissed) return null;

  return (
    <div className="fixed inset-0 z-[100] bg-[#0B0F14]/96 flex flex-col items-center justify-center p-8 text-center">
      <div className="w-16 h-16 rounded-2xl border border-[#38BDF8]/60 bg-[#121821] flex items-center justify-center mb-5">
        <RotateCw className="w-8 h-8 text-[#EA6A24]" />
      </div>
      <h2 className="font-display text-xl font-bold text-white tracking-wide">
        Rotate Phone Sideways
      </h2>
      <p className="text-xs text-slate-300 mt-2 max-w-xs leading-relaxed">
        Hold your phone horizontally for wide fullscreen controls and camera aiming.
      </p>
      <div className="mt-6 flex flex-col gap-2.5 w-full max-w-xs">
        <button
          type="button"
          onClick={() => {
            void requestLandscapeFullscreen();
            setDismissed(true);
            onForceRotatedChange(true);
          }}
          className="w-full px-6 py-3 rounded-xl bg-[#EA6A24] hover:bg-[#F37B39] text-white font-display font-bold tracking-wider text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <RotateCw className="w-4 h-4" />
          <span>Turn Controls Sideways</span>
        </button>
        <button
          type="button"
          onClick={() => {
            void requestLandscapeFullscreen();
            setDismissed(true);
            onForceRotatedChange(false);
          }}
          className="w-full px-6 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span>Continue Normal</span>
        </button>
      </div>
    </div>
  );
}
