import { useEffect, useRef, useState } from 'react';
import { Copy, Check, ArrowLeft, Play, ArrowLeftRight } from 'lucide-react';
import { GameConfig } from '../game/GameConfig';
import type { TeamColor } from '../game/types';
import {
  getOpponentColor,
  getPlayerColor,
  startRoomMatch,
  subscribeRoom,
  subscribeRoomPlayers,
  swapRoomColors,
  updatePlayerState,
  type RoomDoc,
  type RoomPlayerDoc,
} from '../firebase/roomService';

interface LobbyScreenProps {
  roomCode: string;
  currentUid: string;
  displayName: string;
  onMatchStart: (
    room: RoomDoc,
    opponent: RoomPlayerDoc,
    myColor: TeamColor,
    opponentColor: TeamColor,
  ) => void;
  onLeave: () => void;
}

export function LobbyScreen({
  roomCode,
  currentUid,
  displayName,
  onMatchStart,
  onLeave,
}: LobbyScreenProps) {
  const [room, setRoom] = useState<RoomDoc | null>(null);
  const [players, setPlayers] = useState<Record<string, RoomPlayerDoc>>({});
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startedRef = useRef(false);

  useEffect(() => {
    const unsubRoom = subscribeRoom(roomCode, (r) => setRoom(r));
    const unsubPlayers = subscribeRoomPlayers(roomCode, (p) => setPlayers(p));
    return () => {
      unsubRoom();
      unsubPlayers();
    };
  }, [roomCode]);

  const isHost = room?.hostUid === currentUid;
  const me = players[currentUid];
  const opponentUid = room ? (isHost ? room.guestUid : room.hostUid) : '';
  const opponent = opponentUid ? players[opponentUid] : undefined;
  const bothJoined = Boolean(room?.guestUid && opponent);
  const bothReady = Boolean(bothJoined && me?.ready && opponent?.ready);

  useEffect(() => {
    if (room && room.status === 'playing' && opponent && !startedRef.current) {
      startedRef.current = true;
      onMatchStart(
        room,
        opponent,
        getPlayerColor(room, currentUid),
        getOpponentColor(room, currentUid),
      );
    }
  }, [currentUid, onMatchStart, opponent, room]);

  const handleToggleReady = async () => {
    if (!me) return;
    setError(null);
    setBusy(true);
    try {
      await updatePlayerState(roomCode, { ready: !me.ready, displayName });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update ready state.');
    } finally {
      setBusy(false);
    }
  };

  const handleSwapColors = async () => {
    if (!isHost || !room || room.status !== 'waiting') return;
    setError(null);
    setBusy(true);
    try {
      await swapRoomColors(roomCode, room.guestColor, room.hostColor);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to swap colors.');
    } finally {
      setBusy(false);
    }
  };

  const handleStart = async () => {
    if (!isHost || !bothReady) return;
    setError(null);
    setBusy(true);
    try {
      await startRoomMatch(roomCode);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to start match.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Room Raiders AR',
          text: `Join my 1v1 match! Room code: ${roomCode}`,
        });
      } else {
        await navigator.clipboard.writeText(roomCode);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      try {
        await navigator.clipboard.writeText(roomCode);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      } catch {
        // Ignore clipboard errors
      }
    }
  };

  // Assign players to RED vs BLUE side-by-side boxes
  const hostColor: TeamColor = room?.hostColor ?? 'red';
  const hostDoc = room ? players[room.hostUid] : undefined;
  const guestDoc = room && room.guestUid ? players[room.guestUid] : undefined;

  const redSlot = hostColor === 'red'
    ? { player: hostDoc, isHost: true, isMe: room?.hostUid === currentUid }
    : { player: guestDoc, isHost: false, isMe: Boolean(room?.guestUid && room.guestUid === currentUid) };

  const blueSlot = hostColor === 'blue'
    ? { player: hostDoc, isHost: true, isMe: room?.hostUid === currentUid }
    : { player: guestDoc, isHost: false, isMe: Boolean(room?.guestUid && room.guestUid === currentUid) };

  let stepHint = 'Share the room code so your opponent can join.';
  if (bothJoined && !bothReady) {
    if (!me?.ready && !opponent?.ready) {
      stepHint = 'No shirt color needed — both players tap Ready!';
    } else if (!me?.ready) {
      stepHint = 'Opponent is Ready! Tap Ready to lock in.';
    } else {
      stepHint = 'Waiting for opponent to tap Ready...';
    }
  } else if (bothReady) {
    stepHint = isHost
      ? 'Both Ready! Tap Start Match (Best of 3 Rounds).'
      : 'Both Ready! Waiting for Host to tap Start Match.';
  }

  let startDisabledReason = 'Start Match';
  if (!bothJoined) startDisabledReason = 'Waiting for Opponent';
  else if (!me?.ready) startDisabledReason = 'Tap Ready First';
  else if (!opponent?.ready) startDisabledReason = 'Waiting for Opponent Ready';

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0B0F14]">
      <img
        src={GameConfig.FALLBACK_ROOM_IMAGE}
        alt="Lobby backdrop"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover opacity-28"
      />
      <div className="absolute inset-0 bg-[#0B0F14]/78" />

      <main className="relative z-10 w-full h-full safe-area-hud flex flex-col justify-between px-4 py-2.5 sm:p-5">
        {/* Top bar: Back | Room Code + Share | Best-of-3 tag */}
        <header className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onLeave}
            className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-slate-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-2.5 bg-[#10161F]/92 border border-white/14 rounded-xl px-3.5 py-1">
            <div className="text-center leading-none">
              <div className="font-mono text-[9px] text-slate-400 tracking-widest">ROOM CODE</div>
              <div className="font-display font-bold text-2xl sm:text-3xl tracking-[0.22em] text-white tabular-nums mt-0.5">
                {roomCode}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/18 text-slate-100 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Share'}</span>
            </button>
          </div>

          <div className="font-mono text-[10px] text-slate-400 tracking-wider text-right shrink-0 hidden sm:block">
            1V1 · BEST OF 3
          </div>
        </header>

        {/* Side-by-side RED vs BLUE Boxes */}
        <div className="w-full max-w-2xl mx-auto my-auto space-y-2.5">
          <p className="text-center font-mono text-[11px] text-slate-300">
            {stepHint}
          </p>

          <div className="grid grid-cols-2 gap-3 items-stretch">
            {/* RED Box */}
            <div className="rounded-2xl bg-[#1A0D10]/88 border-2 border-red-500/65 p-3 sm:p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display font-bold text-sm sm:text-base tracking-widest text-red-400">
                  RED
                </span>
                <span className="font-mono text-[10px] text-red-200/75">
                  Team Red
                </span>
              </div>

              <div className="my-2.5 sm:my-4">
                <div className="text-sm sm:text-lg font-bold text-white truncate">
                  {redSlot.player ? redSlot.player.displayName : 'Waiting for Opponent...'}
                </div>
                <div className="font-mono text-[10px] text-slate-400 mt-0.5">
                  {redSlot.player ? `${redSlot.isHost ? 'HOST' : 'GUEST'}${redSlot.isMe ? ' · YOU' : ''}` : 'Empty slot'}
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-white/10">
                <span className="font-mono text-[10px] text-slate-400">STATUS</span>
                <span
                  className={`font-mono text-[11px] font-bold tracking-wider ${
                    !redSlot.player
                      ? 'text-slate-500'
                      : redSlot.player.ready
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                  }`}
                >
                  {!redSlot.player ? 'WAITING' : redSlot.player.ready ? 'READY' : 'NOT READY'}
                </span>
              </div>
            </div>

            {/* BLUE Box */}
            <div className="rounded-2xl bg-[#0B1420]/88 border-2 border-sky-500/65 p-3 sm:p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display font-bold text-sm sm:text-base tracking-widest text-sky-400">
                  BLUE
                </span>
                <span className="font-mono text-[10px] text-sky-200/75">
                  Team Blue
                </span>
              </div>

              <div className="my-2.5 sm:my-4">
                <div className="text-sm sm:text-lg font-bold text-white truncate">
                  {blueSlot.player ? blueSlot.player.displayName : 'Waiting for Opponent...'}
                </div>
                <div className="font-mono text-[10px] text-slate-400 mt-0.5">
                  {blueSlot.player ? `${blueSlot.isHost ? 'HOST' : 'GUEST'}${blueSlot.isMe ? ' · YOU' : ''}` : 'Empty slot'}
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-white/10">
                <span className="font-mono text-[10px] text-slate-400">STATUS</span>
                <span
                  className={`font-mono text-[11px] font-bold tracking-wider ${
                    !blueSlot.player
                      ? 'text-slate-500'
                      : blueSlot.player.ready
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                  }`}
                >
                  {!blueSlot.player ? 'WAITING' : blueSlot.player.ready ? 'READY' : 'NOT READY'}
                </span>
              </div>
            </div>
          </div>

          {error && <p className="text-center text-xs text-red-400">{error}</p>}
        </div>

        {/* Bottom Action Strip */}
        <footer className="w-full max-w-2xl mx-auto flex items-center justify-center gap-2.5">
          {isHost && (
            <button
              type="button"
              disabled={busy || !room || room.status !== 'waiting'}
              onClick={() => void handleSwapColors()}
              className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/16 disabled:opacity-45 text-slate-100 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Swap Colors</span>
            </button>
          )}

          <button
            type="button"
            disabled={busy || !me}
            onClick={() => void handleToggleReady()}
            className={`flex-1 max-w-[200px] py-2.5 rounded-xl font-display font-bold text-sm cursor-pointer transition-colors disabled:opacity-50 ${
              me?.ready
                ? 'bg-emerald-600/90 hover:bg-emerald-600 text-white'
                : 'bg-[#0284C7] hover:bg-[#0369A1] text-white'
            }`}
          >
            {me?.ready ? 'Ready ✓' : 'Ready'}
          </button>

          {isHost && (
            <button
              type="button"
              disabled={!bothReady || busy}
              onClick={() => void handleStart()}
              className={`flex-1 max-w-[240px] py-2.5 rounded-xl font-display font-bold text-sm inline-flex items-center justify-center gap-2 ${
                bothReady
                  ? 'bg-[#EA6A24] hover:bg-[#F37B39] text-white cursor-pointer'
                  : 'bg-white/10 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Play className="w-4 h-4 fill-current" />
              <span className="truncate">{bothReady ? 'Start Match' : startDisabledReason}</span>
            </button>
          )}
        </footer>
      </main>
    </div>
  );
}
