import { useState } from 'react';
import { ShieldAlert, Check } from 'lucide-react';
import { GameConfig } from '../game/GameConfig';
import { BrandMark } from './BrandMark';

interface SplashSafetyScreenProps {
  onAccept: () => void;
}

const SAFETY_RULES = [
  'Play indoors in a private, well-lit space with clear floor paths.',
  'Stay away from stairs, roads, balconies, glass furniture, and bystanders.',
  'Never aim your phone at strangers or anyone who is not part of the match.',
  'Be aware of your surroundings at all times while moving or aiming.',
];

export function SplashSafetyScreen({ onAccept }: SplashSafetyScreenProps) {
  const [confirmedAge, setConfirmedAge] = useState(false);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0B0F14]">
      <img
        src={GameConfig.FALLBACK_ROOM_IMAGE}
        alt="Indoor play room backdrop"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover opacity-35"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#0B0F14] via-[#0B0F14]/80 to-[#0B0F14]/65" />

      <main className="relative z-10 w-full h-full safe-area-hud flex items-center justify-center p-4 sm:p-8 overflow-y-auto">
        <div className="w-full max-w-2xl bg-[#10161F]/92 border border-white/12 rounded-2xl p-6 sm:p-8 shadow-2xl">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-white/10">
            <BrandMark compact />
            <div className="inline-flex items-center gap-2 text-amber-400 text-xs font-mono tracking-wider whitespace-nowrap shrink-0">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>18+ SAFETY CHECK</span>
            </div>
          </div>

          <h1 className="font-display text-xl sm:text-2xl font-semibold text-white mt-5">
            Before You Play
          </h1>
          <p className="text-sm text-slate-300 mt-1.5 leading-relaxed">
            Room Raiders AR uses your rear camera to show your room live on screen. Camera frames
            stay on your device and are never recorded or uploaded.
          </p>

          <ul className="mt-5 space-y-2.5 text-sm text-slate-200">
            {SAFETY_RULES.map((rule) => (
              <li key={rule} className="flex items-start gap-3">
                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#EA6A24] shrink-0" />
                <span>{rule}</span>
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={() => setConfirmedAge((prev) => !prev)}
            className="mt-6 w-full flex items-center gap-3 text-left px-4 py-3 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.07] transition-colors cursor-pointer"
          >
            <span
              className={`w-5 h-5 rounded flex items-center justify-center border transition-colors shrink-0 ${
                confirmedAge
                  ? 'bg-[#EA6A24] border-[#EA6A24] text-white'
                  : 'border-slate-400 bg-transparent'
              }`}
            >
              {confirmedAge && <Check className="w-3.5 h-3.5 stroke-[3]" />}
            </span>
            <span className="text-sm text-slate-100 font-medium">
              I confirm I am 18+ and will follow all indoor safety rules.
            </span>
          </button>

          <div className="mt-6 flex items-center justify-end">
            <button
              type="button"
              disabled={!confirmedAge}
              onClick={onAccept}
              className={`px-7 py-3 rounded-xl font-display font-semibold tracking-wider text-sm transition-all whitespace-nowrap ${
                confirmedAge
                  ? 'bg-[#EA6A24] hover:bg-[#F37B39] text-white cursor-pointer shadow-lg shadow-orange-950/40'
                  : 'bg-slate-700/60 text-slate-400 cursor-not-allowed'
              }`}
            >
              Accept & Enter
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
