import { Trophy, RotateCcw, Home } from 'lucide-react';
import { GameConfig } from '../game/GameConfig';
import type { MatchResultSummary } from '../game/types';

interface ResultScreenProps {
  result: MatchResultSummary;
  onRematch: () => void;
  onHome: () => void;
}

export function ResultScreen({ result, onRematch, onHome }: ResultScreenProps) {
  const accuracy =
    result.shotsFired > 0 ? Math.round((result.hits / result.shotsFired) * 100) : 0;

  const title =
    result.outcome === 'win'
      ? 'VICTORY'
      : result.outcome === 'lose'
        ? 'DEFEAT'
        : 'DRAW';

  const titleColor =
    result.outcome === 'win'
      ? 'text-emerald-400'
      : result.outcome === 'lose'
        ? 'text-red-400'
        : 'text-amber-300';

  const myColorLabel = result.myColor === 'red' ? 'RED' : 'BLUE';
  const oppColorLabel = result.opponentColor === 'red' ? 'RED' : 'BLUE';
  const myColorClass = result.myColor === 'red' ? 'text-red-400' : 'text-sky-400';
  const oppColorClass = result.opponentColor === 'red' ? 'text-red-400' : 'text-sky-400';

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0B0F14]">
      <img
        src={GameConfig.FALLBACK_ROOM_IMAGE}
        alt="Match result backdrop"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover opacity-28"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#0B0F14] via-[#0B0F14]/82 to-[#0B0F14]/70" />

      <main className="relative z-10 w-full h-full safe-area-hud flex items-center justify-center p-3 sm:p-4">
        <div className="w-full max-w-lg bg-[#10161F]/94 border border-white/14 rounded-2xl p-5 sm:p-7 shadow-2xl">
          <div className="flex flex-col items-center text-center">
            <Trophy className={`w-8 h-8 mb-1.5 ${titleColor}`} />
            <h1 className={`font-display font-bold text-3xl sm:text-5xl tracking-[0.16em] ${titleColor}`}>
              {title}
            </h1>

            <div className="mt-2.5 flex items-center justify-center gap-3 font-mono text-xs sm:text-sm tabular-nums">
              <div className="flex items-center gap-1.5">
                <span className={`font-bold ${myColorClass}`}>{myColorLabel}</span>
                <span className="text-white truncate max-w-[110px]">{result.playerName}</span>
              </div>
              <span className="font-display font-bold text-2xl text-white">
                {result.myRoundWins} — {result.opponentRoundWins}
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-200 truncate max-w-[110px]">{result.opponentName}</span>
                <span className={`font-bold ${oppColorClass}`}>{oppColorLabel}</span>
              </div>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-4 gap-2.5 text-center">
            <div className="bg-white/[0.04] border border-white/10 rounded-xl p-2.5">
              <div className="font-mono text-lg sm:text-xl font-bold text-white tabular-nums">{result.shotsFired}</div>
              <div className="font-mono text-[9px] sm:text-[10px] text-slate-400 mt-0.5">SHOTS</div>
            </div>
            <div className="bg-white/[0.04] border border-white/10 rounded-xl p-2.5">
              <div className="font-mono text-lg sm:text-xl font-bold text-[#38BDF8] tabular-nums">{result.hits}</div>
              <div className="font-mono text-[9px] sm:text-[10px] text-slate-400 mt-0.5">HITS</div>
            </div>
            <div className="bg-white/[0.04] border border-white/10 rounded-xl p-2.5">
              <div className="font-mono text-lg sm:text-xl font-bold text-amber-300 tabular-nums">{accuracy}%</div>
              <div className="font-mono text-[9px] sm:text-[10px] text-slate-400 mt-0.5">ACCURACY</div>
            </div>
            <div className="bg-white/[0.04] border border-white/10 rounded-xl p-2.5">
              <div className="font-mono text-lg sm:text-xl font-bold text-[#EA6A24] tabular-nums">{result.damageDealt}</div>
              <div className="font-mono text-[9px] sm:text-[10px] text-slate-400 mt-0.5">DAMAGE</div>
            </div>
          </div>

          <div className="text-center font-mono text-xs text-slate-400 mt-2.5 tabular-nums">
            Headshots: <strong className="text-white">{result.headshots}</strong>
          </div>

          <div className="mt-5 flex items-center gap-3">
            <button
              type="button"
              onClick={onRematch}
              className="flex-1 py-2.5 rounded-xl bg-[#EA6A24] hover:bg-[#F37B39] text-white font-display font-bold tracking-wider text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>New Room</span>
            </button>
            <button
              type="button"
              onClick={onHome}
              className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-display font-bold tracking-wider text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Home className="w-4 h-4" />
              <span>Home</span>
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
