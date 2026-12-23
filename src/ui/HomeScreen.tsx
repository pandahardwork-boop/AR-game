import { useState } from 'react';
import { Settings, Users, LogIn, LogOut, Download } from 'lucide-react';
import type { User } from 'firebase/auth';
import { GameConfig } from '../game/GameConfig';
import { normalizeRoomCode } from '../firebase/roomService';
import { BrandMark } from './BrandMark';
import { requestLandscapeFullscreen } from './OrientationGuard';
import { usePWAInstall } from './usePWAInstall';

interface HomeScreenProps {
  user: User | null;
  authReady: boolean;
  playerName: string;
  onPlayerNameChange: (name: string) => void;
  onSignIn: () => Promise<boolean>;
  onSignOut: () => Promise<void>;
  onCreateRoom: () => Promise<void>;
  onJoinRoom: (code: string) => Promise<void>;
  onOpenSettings: () => void;
}

export function HomeScreen({
  user,
  authReady,
  playerName,
  onPlayerNameChange,
  onSignIn,
  onSignOut,
  onCreateRoom,
  onJoinRoom,
  onOpenSettings,
}: HomeScreenProps) {
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pwa = usePWAInstall();

  const runAction = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = () => {
    if (!user) {
      void runAction(async () => {
        const signedIn = await onSignIn();
        if (!signedIn) return;
        void requestLandscapeFullscreen();
        await onCreateRoom();
      });
      return;
    }
    void requestLandscapeFullscreen();
    void runAction(onCreateRoom);
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    if (joinCode.length !== 4) {
      setError('Enter 4-letter room code.');
      return;
    }
    if (!user) {
      void runAction(async () => {
        const signedIn = await onSignIn();
        if (!signedIn) return;
        void requestLandscapeFullscreen();
        await onJoinRoom(joinCode);
      });
      return;
    }
    void requestLandscapeFullscreen();
    void runAction(() => onJoinRoom(joinCode));
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0B0F14]">
      <img
        src={GameConfig.FALLBACK_ROOM_IMAGE}
        alt="Indoor room backdrop"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover opacity-50"
      />
      <div className="absolute inset-0 bg-gradient-to-r from-[#0B0F14]/92 via-[#0B0F14]/72 to-[#0B0F14]/42" />

      <div className="relative z-10 w-full h-full safe-area-hud flex flex-col justify-between p-4 sm:p-7">
        {/* Clean minimal top strip */}
        <header className="flex items-center justify-between gap-3">
          {authReady && user ? (
            <div className="inline-flex items-center gap-2 bg-black/40 border border-white/10 rounded-lg px-2.5 py-1 opacity-85">
              {user.photoURL && (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Player'}
                  referrerPolicy="no-referrer"
                  className="w-5 h-5 rounded-full"
                />
              )}
              <span className="text-xs text-slate-200 truncate max-w-[130px]">
                {user.displayName || user.email}
              </span>
              <button
                type="button"
                onClick={() => void runAction(onSignOut)}
                aria-label="Sign out"
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy || !authReady}
              onClick={() => void runAction(async () => { await onSignIn(); })}
              className="px-3 py-1.5 rounded-lg bg-white/90 hover:bg-white text-slate-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Sign In</span>
            </button>
          )}

          <div className="flex items-center gap-2">
            {pwa.isInstallable && !pwa.isInstalled && (
              <button
                type="button"
                onClick={() => void pwa.install()}
                className="px-2.5 py-1.5 rounded-lg bg-[#0284C7]/75 hover:bg-[#0284C7] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Install</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Settings"
              className="w-9 h-9 rounded-lg bg-black/40 hover:bg-black/60 border border-white/12 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Direct Create / Join center — NO Solo Practice, NO extra buttons */}
        <main className="w-full max-w-md my-auto">
          <BrandMark />

          <div className="mt-4 flex flex-col gap-3">
            <input
              type="text"
              maxLength={24}
              value={playerName}
              onChange={(e) => onPlayerNameChange(e.target.value)}
              placeholder="Your name"
              aria-label="Your name"
              className="w-full max-w-xs px-3.5 py-2 rounded-lg bg-black/45 border border-white/14 focus:border-[#38BDF8] focus:outline-none text-white text-sm placeholder:text-slate-500"
            />

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={handleCreate}
                className="px-6 py-3 rounded-xl bg-[#EA6A24] hover:bg-[#F37B39] active:scale-[0.98] text-white font-display font-bold tracking-wider text-sm inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Users className="w-4 h-4" />
                <span>Create Room</span>
              </button>

              <form onSubmit={handleJoin} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={4}
                  value={joinCode}
                  onChange={(e) => setJoinCode(normalizeRoomCode(e.target.value))}
                  placeholder="CODE"
                  aria-label="Room code"
                  className="w-28 px-3 py-2.5 rounded-xl bg-black/55 border border-white/20 focus:border-[#38BDF8] text-white font-mono text-base tracking-[0.22em] text-center uppercase focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || joinCode.length !== 4}
                  className="px-5 py-3 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-40 text-white font-display font-bold tracking-wider text-sm cursor-pointer whitespace-nowrap"
                >
                  Join
                </button>
              </form>
            </div>

            {error && <p className="text-xs text-red-300 font-medium">{error}</p>}
          </div>
        </main>

        <div className="h-1" />
      </div>
    </div>
  );
}
