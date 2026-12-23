import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { GameConfig } from '../game/GameConfig';
import type { TeamColor } from '../game/types';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

// No confusing characters: excludes O/0, I/1
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type RoomStatus = 'waiting' | 'playing' | 'finished';
export type RoundPhase = 'countdown' | 'active' | 'intermission';
export type HitZone = 'none' | 'head' | 'torso' | 'limb';

export interface RoomDoc {
  roomCode: string;
  hostUid: string;
  guestUid: string;
  hostColor: TeamColor;
  guestColor: TeamColor;
  status: RoomStatus;
  roundNumber: number;
  roundPhase: RoundPhase;
  hostRoundWins: number;
  guestRoundWins: number;
  lastRoundWinnerUid: string;
  roundStartAtMs: number;
  roundDurationSec: number;
  winnerUid: string;
}

export interface RoomPlayerDoc {
  uid: string;
  displayName: string;
  hp: number;
  ready: boolean;
  connected: boolean;
  shotsFired: number;
  hits: number;
  headshots: number;
  damageDealt: number;
}

export interface RoomEventDoc {
  id: string;
  fromUid: string;
  type: 'shot' | 'hit';
  zone: HitZone;
  damage: number;
  roundNumber: number;
  seq: number;
}

export interface UserProfileDoc {
  uid: string;
  displayName: string;
  matchesPlayed: number;
  wins: number;
}

export function sanitizeDisplayName(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, ' ').slice(0, 24);
  return cleaned.length > 0 ? cleaned : 'Raider';
}

export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export function normalizeRoomCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^ABCDEFGHJKLMNPQRSTUVWXYZ23456789]/g, '')
    .slice(0, 4);
}

export function isValidRoomCode(code: string): boolean {
  return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/.test(code);
}

export function getPlayerColor(room: RoomDoc, uid: string): TeamColor {
  return room.hostUid === uid ? room.hostColor : room.guestColor;
}

export function getOpponentColor(room: RoomDoc, uid: string): TeamColor {
  return room.hostUid === uid ? room.guestColor : room.hostColor;
}

export async function ensureUserProfile(displayName: string): Promise<UserProfileDoc> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');
  const path = `userProfiles/${user.uid}`;
  const ref = doc(db, 'userProfiles', user.uid);
  const safeName = sanitizeDisplayName(displayName || user.displayName || 'Raider');

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const profile = {
        uid: user.uid,
        displayName: safeName,
        matchesPlayed: 0,
        wins: 0,
        updatedAt: serverTimestamp(),
      };
      await setDoc(ref, profile);
      return { uid: user.uid, displayName: safeName, matchesPlayed: 0, wins: 0 };
    }
    const data = snap.data() as UserProfileDoc;
    if (safeName && safeName !== data.displayName) {
      await updateDoc(ref, { displayName: safeName, updatedAt: serverTimestamp() });
      return { ...data, displayName: safeName };
    }
    return data;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function recordMatchOutcome(won: boolean): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const ref = doc(db, 'userProfiles', user.uid);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const d = snap.data() as UserProfileDoc;
      tx.update(ref, {
        matchesPlayed: Math.min(1000000, (d.matchesPlayed || 0) + 1),
        wins: Math.min(1000000, (d.wins || 0) + (won ? 1 : 0)),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    console.warn('[roomService] Failed to record match outcome:', err);
  }
}

/**
 * Creates a brand-new 4-char 1v1 Best-of-3 room code where caller is hostUid (RED by default).
 */
export async function createRoom(displayName: string): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in with Google first.');
  const safeName = sanitizeDisplayName(displayName);

  for (let attempt = 0; attempt < 6; attempt++) {
    const code = generateRoomCode();
    const roomRef = doc(db, 'rooms', code);
    const roomPath = `rooms/${code}`;
    try {
      const existing = await getDoc(roomRef);
      if (existing.exists()) continue;

      await setDoc(roomRef, {
        roomCode: code,
        hostUid: user.uid,
        guestUid: '',
        hostColor: 'red',
        guestColor: 'blue',
        status: 'waiting',
        roundNumber: 1,
        roundPhase: 'countdown',
        hostRoundWins: 0,
        guestRoundWins: 0,
        lastRoundWinnerUid: '',
        roundStartAtMs: 0,
        roundDurationSec: GameConfig.MATCH_TIME_SECONDS,
        winnerUid: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const playerRef = doc(db, 'rooms', code, 'players', user.uid);
      await setDoc(playerRef, {
        uid: user.uid,
        displayName: safeName,
        hp: GameConfig.MAX_HP,
        ready: false,
        connected: true,
        shotsFired: 0,
        hits: 0,
        headshots: 0,
        damageDealt: 0,
        updatedAt: serverTimestamp(),
      });

      return code;
    } catch (err) {
      if (attempt === 5) {
        handleFirestoreError(err, OperationType.CREATE, roomPath);
      }
    }
  }
  throw new Error('Could not generate a unique room code. Please try again.');
}

/**
 * Joins an existing waiting room as guestUid (BLUE by default).
 */
export async function joinRoom(rawCode: string, displayName: string): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in with Google first.');

  const code = normalizeRoomCode(rawCode);
  if (!isValidRoomCode(code)) {
    throw new Error('Enter a valid 4-character room code.');
  }

  const safeName = sanitizeDisplayName(displayName);
  const roomRef = doc(db, 'rooms', code);
  const roomPath = `rooms/${code}`;

  try {
    const snap = await getDoc(roomRef);
    if (!snap.exists()) {
      throw new Error(`Room ${code} was not found.`);
    }
    const data = snap.data() as RoomDoc;

    // Rejoin if already participant
    if (data.hostUid === user.uid || data.guestUid === user.uid) {
      if (data.status === 'finished') {
        throw new Error(`Match in room ${code} has already finished.`);
      }
      await updatePlayerState(code, { connected: true, displayName: safeName });
      return code;
    }

    if (data.status !== 'waiting') {
      throw new Error(`Room ${code} is already in progress.`);
    }
    if (data.guestUid && data.guestUid !== user.uid) {
      throw new Error(`Room ${code} is already full.`);
    }

    // Step 1: Claim guestUid first (strict security rule gate)
    await updateDoc(roomRef, {
      guestUid: user.uid,
      updatedAt: serverTimestamp(),
    });

    // Step 2: Create own player doc after guestUid succeeds
    const playerRef = doc(db, 'rooms', code, 'players', user.uid);
    await setDoc(playerRef, {
      uid: user.uid,
      displayName: safeName,
      hp: GameConfig.MAX_HP,
      ready: false,
      connected: true,
      shotsFired: 0,
      hits: 0,
      headshots: 0,
      damageDealt: 0,
      updatedAt: serverTimestamp(),
    });

    return code;
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('not found') ||
        err.message.includes('already') ||
        err.message.includes('valid 4-character'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, roomPath);
  }
}

export async function swapRoomColors(
  roomCode: string,
  nextHostColor: TeamColor,
  nextGuestColor: TeamColor,
): Promise<void> {
  if (nextHostColor === nextGuestColor) return;
  const roomRef = doc(db, 'rooms', roomCode);
  const path = `rooms/${roomCode}`;
  try {
    await updateDoc(roomRef, {
      hostColor: nextHostColor,
      guestColor: nextGuestColor,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updatePlayerState(
  roomCode: string,
  partial: Partial<Omit<RoomPlayerDoc, 'uid'>>,
): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const path = `rooms/${roomCode}/players/${user.uid}`;
  const playerRef = doc(db, 'rooms', roomCode, 'players', user.uid);
  const clamped: Record<string, unknown> = { updatedAt: serverTimestamp() };

  if (partial.displayName !== undefined) clamped.displayName = sanitizeDisplayName(partial.displayName);
  if (partial.hp !== undefined) clamped.hp = Math.max(0, Math.min(GameConfig.MAX_HP, Math.round(partial.hp)));
  if (partial.ready !== undefined) clamped.ready = Boolean(partial.ready);
  if (partial.connected !== undefined) clamped.connected = Boolean(partial.connected);
  if (partial.shotsFired !== undefined) clamped.shotsFired = Math.max(0, Math.min(10000, Math.round(partial.shotsFired)));
  if (partial.hits !== undefined) clamped.hits = Math.max(0, Math.min(10000, Math.round(partial.hits)));
  if (partial.headshots !== undefined) clamped.headshots = Math.max(0, Math.min(10000, Math.round(partial.headshots)));
  if (partial.damageDealt !== undefined) clamped.damageDealt = Math.max(0, Math.min(100000, Math.round(partial.damageDealt)));

  try {
    await updateDoc(playerRef, clamped);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function startRoomMatch(roomCode: string): Promise<void> {
  const roomRef = doc(db, 'rooms', roomCode);
  const path = `rooms/${roomCode}`;
  try {
    await updateDoc(roomRef, {
      status: 'playing',
      roundNumber: 1,
      roundPhase: 'countdown',
      roundStartAtMs: Date.now() + GameConfig.COUNTDOWN_SECONDS * 1000,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Transitions the current round from countdown -> active idempotently via transaction.
 */
export async function activateRound(roomCode: string, expectedRound: number): Promise<void> {
  const roomRef = doc(db, 'rooms', roomCode);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists()) return;
      const d = snap.data() as RoomDoc;
      if (d.status !== 'playing' || d.roundNumber !== expectedRound || d.roundPhase !== 'countdown') {
        return;
      }
      tx.update(roomRef, {
        roundPhase: 'active',
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    console.warn('[roomService] activateRound skipped:', err);
  }
}

/**
 * Concludes the active round idempotently via transaction.
 * First player to 2 round wins (or completing Round 3 with a leader) finishes the match.
 */
export async function concludeRound(
  roomCode: string,
  expectedRound: number,
  roundWinnerUid: string,
): Promise<RoomDoc | null> {
  const roomRef = doc(db, 'rooms', roomCode);
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists()) return null;
      const d = snap.data() as RoomDoc;
      if (d.status !== 'playing' || d.roundNumber !== expectedRound || d.roundPhase !== 'active') {
        return d;
      }

      const validWinner =
        roundWinnerUid === d.hostUid || roundWinnerUid === d.guestUid ? roundWinnerUid : 'draw';
      const nextHostWins = d.hostRoundWins + (validWinner === d.hostUid ? 1 : 0);
      const nextGuestWins = d.guestRoundWins + (validWinner === d.guestUid ? 1 : 0);

      let nextStatus: RoomStatus = 'playing';
      let matchWinnerUid = '';

      if (nextHostWins >= GameConfig.ROUNDS_TO_WIN) {
        nextStatus = 'finished';
        matchWinnerUid = d.hostUid;
      } else if (nextGuestWins >= GameConfig.ROUNDS_TO_WIN) {
        nextStatus = 'finished';
        matchWinnerUid = d.guestUid;
      } else if (expectedRound >= GameConfig.MAX_ROUNDS) {
        nextStatus = 'finished';
        if (nextHostWins > nextGuestWins) {
          matchWinnerUid = d.hostUid;
        } else if (nextGuestWins > nextHostWins) {
          matchWinnerUid = d.guestUid;
        } else {
          matchWinnerUid = 'draw';
        }
      }

      const updates = {
        roundPhase: 'intermission' as RoundPhase,
        hostRoundWins: nextHostWins,
        guestRoundWins: nextGuestWins,
        lastRoundWinnerUid: validWinner,
        status: nextStatus,
        winnerUid: matchWinnerUid,
        updatedAt: serverTimestamp(),
      };
      tx.update(roomRef, updates);
      return { ...d, ...updates };
    });
  } catch (err) {
    console.warn('[roomService] concludeRound skipped:', err);
    return null;
  }
}

/**
 * Advances from intermission -> next round countdown idempotently via transaction.
 */
export async function advanceToNextRound(roomCode: string, expectedRound: number): Promise<void> {
  const nextRound = expectedRound + 1;
  if (nextRound > GameConfig.MAX_ROUNDS) return;
  const roomRef = doc(db, 'rooms', roomCode);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists()) return;
      const d = snap.data() as RoomDoc;
      if (d.status !== 'playing' || d.roundNumber !== expectedRound || d.roundPhase !== 'intermission') {
        return;
      }
      tx.update(roomRef, {
        roundNumber: nextRound,
        roundPhase: 'countdown',
        roundStartAtMs: Date.now() + GameConfig.COUNTDOWN_SECONDS * 1000,
        lastRoundWinnerUid: '',
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    console.warn('[roomService] advanceToNextRound skipped:', err);
  }
}

export async function pushRoomEvent(
  roomCode: string,
  event: { type: 'shot' | 'hit'; zone: HitZone; damage: number; roundNumber: number; seq: number },
): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const eventId = `${user.uid.slice(0, 8)}_r${event.roundNumber}_${event.seq}_${Date.now()}`;
  const path = `rooms/${roomCode}/events/${eventId}`;
  const eventRef = doc(db, 'rooms', roomCode, 'events', eventId);

  const safeDamage =
    event.damage === 50 || event.damage === 25 || event.damage === 15 ? event.damage : 0;
  const safeRound = Math.max(1, Math.min(GameConfig.MAX_ROUNDS, Math.round(event.roundNumber)));

  try {
    await setDoc(eventRef, {
      fromUid: user.uid,
      type: event.type,
      zone: event.zone,
      damage: safeDamage,
      roundNumber: safeRound,
      seq: Math.max(1, Math.min(10000, event.seq)),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    // Late event right as a round ends is rejected by rules — ignore silently
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
      console.warn('[roomService] Event dropped (round transitioned):', path);
      return;
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeRoom(
  roomCode: string,
  onData: (room: RoomDoc | null) => void,
): Unsubscribe {
  const path = `rooms/${roomCode}`;
  return onSnapshot(
    doc(db, 'rooms', roomCode),
    (snap) => {
      onData(snap.exists() ? (snap.data() as RoomDoc) : null);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    },
  );
}

export function subscribeRoomPlayers(
  roomCode: string,
  onData: (players: Record<string, RoomPlayerDoc>) => void,
): Unsubscribe {
  const path = `rooms/${roomCode}/players`;
  const q = query(collection(db, path), limit(4));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, RoomPlayerDoc> = {};
      snap.forEach((d) => {
        const data = d.data() as RoomPlayerDoc;
        map[data.uid] = data;
      });
      onData(map);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export function subscribeRoomEvents(
  roomCode: string,
  onEvent: (event: RoomEventDoc) => void,
): Unsubscribe {
  const path = `rooms/${roomCode}/events`;
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(25));
  return onSnapshot(
    q,
    (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const data = change.doc.data() as Omit<RoomEventDoc, 'id'>;
          onEvent({ id: change.doc.id, ...data });
        }
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}
