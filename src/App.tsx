import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { GameConfig } from './game/GameConfig';
import {
  DEFAULT_SETTINGS,
  type AppScreen,
  type GameSettings,
  type MatchResultSummary,
  type TeamColor,
} from './game/types';
import { auth, googleProvider, testFirestoreConnection } from './firebase/firebase';
import {
  createRoom,
  ensureUserProfile,
  joinRoom,
  type RoomDoc,
  type RoomPlayerDoc,
} from './firebase/roomService';
import { SoundEngine } from './audio/SoundEngine';
import { SplashSafetyScreen } from './ui/SplashSafetyScreen';
import { HomeScreen } from './ui/HomeScreen';
import { LobbyScreen } from './ui/LobbyScreen';
import { BattleScreen } from './ui/BattleScreen';
import { ResultScreen } from './ui/ResultScreen';
import { SettingsModal } from './ui/SettingsModal';
import { OrientationGuard } from './ui/OrientationGuard';

function loadInitialSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(GameConfig.STORAGE_SETTINGS);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<GameSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export default function App() {
  const [screen, setScreen] = useState<AppScreen>(() => {
    try {
      return localStorage.getItem(GameConfig.STORAGE_SAFETY_ACCEPTED) === 'true'
        ? 'home'
        : 'splash';
    } catch {
      return 'splash';
    }
  });

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [forceRotated, setForceRotated] = useState(false);

  const [playerName, setPlayerName] = useState<string>(() => {
    try {
      return localStorage.getItem(GameConfig.STORAGE_PLAYER_NAME) || 'Raider';
    } catch {
      return 'Raider';
    }
  });

  const [settings, setSettings] = useState<GameSettings>(loadInitialSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(null);
  const [activeRoom, setActiveRoom] = useState<RoomDoc | null>(null);
  const [opponentName, setOpponentName] = useState<string>('OPPONENT');
  const [opponentUid, setOpponentUid] = useState<string>('');
  const [myColor, setMyColor] = useState<TeamColor>('red');
  const [opponentColor, setOpponentColor] = useState<TeamColor>('blue');
  const [matchResult, setMatchResult] = useState<MatchResultSummary | null>(null);

  const soundEngineRef = useRef<SoundEngine | null>(null);
  if (!soundEngineRef.current) {
    soundEngineRef.current = new SoundEngine();
  }

  useEffect(() => {
    void testFirestoreConnection();
    void getRedirectResult(auth)
      .then(async (res) => {
        if (res?.user) {
          const chosenName = res.user.displayName?.slice(0, 24) || 'Raider';
          setPlayerName((prev) => (prev === 'Raider' ? chosenName : prev));
          await ensureUserProfile(chosenName);
        }
      })
      .catch((err) => {
        console.warn('[auth] Redirect sign-in error:', err);
      });
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
      if (fbUser?.displayName) {
        setPlayerName((prev) => (prev === 'Raider' ? fbUser.displayName!.slice(0, 24) : prev));
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    soundEngineRef.current?.configure(settings.volume, settings.muted, settings.vibration);
    try {
      localStorage.setItem(GameConfig.STORAGE_SETTINGS, JSON.stringify(settings));
    } catch {
      // Ignore private browsing storage restrictions
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(GameConfig.STORAGE_PLAYER_NAME, playerName);
    } catch {
      // Ignore
    }
  }, [playerName]);

  useEffect(() => {
    return () => {
      soundEngineRef.current?.dispose();
    };
  }, []);

  const handleAcceptSafety = useCallback(() => {
    soundEngineRef.current?.unlock();
    try {
      localStorage.setItem(GameConfig.STORAGE_SAFETY_ACCEPTED, 'true');
    } catch {
      // Ignore
    }
    setScreen('home');
  }, []);

  const handleSignIn = useCallback(async (): Promise<boolean> => {
    try {
      const res = await signInWithPopup(auth, googleProvider);
      const chosenName = res.user.displayName?.slice(0, 24) || playerName || 'Raider';
      setPlayerName(chosenName);
      await ensureUserProfile(chosenName);
      return true;
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';

      if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        throw new Error(
          `Domain "${host}" is not authorized in Firebase Console. Add it under Authentication → Settings → Authorized domains.`,
        );
      }

      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        code === 'auth/web-storage-unsupported'
      ) {
        await signInWithRedirect(auth, googleProvider);
        return false;
      }

      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        throw new Error('Sign-in popup was closed. Please try again.');
      }

      const message = err instanceof Error ? err.message : 'Sign-in failed.';
      throw new Error(code ? `${message} (${code})` : message);
    }
  }, [playerName]);

  const handleSignOut = useCallback(async () => {
    await signOut(auth);
    setActiveRoomCode(null);
    setScreen('home');
  }, []);

  const handleCreateRoom = useCallback(async () => {
    soundEngineRef.current?.unlock();
    await ensureUserProfile(playerName);
    const code = await createRoom(playerName);
    setActiveRoomCode(code);
    setScreen('lobby');
  }, [playerName]);

  const handleJoinRoom = useCallback(
    async (code: string) => {
      soundEngineRef.current?.unlock();
      await ensureUserProfile(playerName);
      const joinedCode = await joinRoom(code, playerName);
      setActiveRoomCode(joinedCode);
      setScreen('lobby');
    },
    [playerName],
  );

  const handleLobbyMatchStart = useCallback(
    (
      room: RoomDoc,
      opponent: RoomPlayerDoc,
      assignedMyColor: TeamColor,
      assignedOppColor: TeamColor,
    ) => {
      soundEngineRef.current?.unlock();
      setActiveRoom(room);
      setOpponentUid(opponent.uid);
      setOpponentName(opponent.displayName);
      setMyColor(assignedMyColor);
      setOpponentColor(assignedOppColor);
      setScreen('battle');
    },
    [],
  );

  const handleMatchFinish = useCallback((summary: MatchResultSummary) => {
    setMatchResult(summary);
    setScreen('result');
  }, []);

  const handleRematch = useCallback(() => {
    if (user) {
      void handleCreateRoom();
    } else {
      setScreen('home');
    }
  }, [handleCreateRoom, user]);

  const handleToggleMute = useCallback(() => {
    setSettings((prev) => ({ ...prev, muted: !prev.muted }));
  }, []);

  // When phone auto-rotate is off and user chose sideways controls, rotate the entire viewport 90°
  const rotatedStyle = forceRotated
    ? {
        position: 'fixed' as const,
        top: '50%',
        left: '50%',
        width: '100dvh',
        height: '100dvw',
        transform: 'translate(-50%, -50%) rotate(90deg)',
        transformOrigin: 'center center',
      }
    : undefined;

  return (
    <div className="w-screen h-screen overflow-hidden bg-[#0B0F14]">
      <OrientationGuard onForceRotatedChange={setForceRotated} />

      <div style={rotatedStyle} className={forceRotated ? 'overflow-hidden bg-[#0B0F14]' : 'w-full h-full'}>
        {screen === 'splash' && <SplashSafetyScreen onAccept={handleAcceptSafety} />}

        {screen === 'home' && (
          <HomeScreen
            user={user}
            authReady={authReady}
            playerName={playerName}
            onPlayerNameChange={setPlayerName}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            onCreateRoom={handleCreateRoom}
            onJoinRoom={handleJoinRoom}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        {screen === 'lobby' && activeRoomCode && user && (
          <LobbyScreen
            roomCode={activeRoomCode}
            currentUid={user.uid}
            displayName={playerName}
            onMatchStart={handleLobbyMatchStart}
            onLeave={() => {
              setActiveRoomCode(null);
              setScreen('home');
            }}
          />
        )}

        {screen === 'battle' && activeRoomCode && activeRoom && user && soundEngineRef.current && (
          <BattleScreen
            roomCode={activeRoomCode}
            currentUid={user.uid}
            playerName={playerName}
            opponentName={opponentName}
            opponentUid={opponentUid}
            myColor={myColor}
            opponentColor={opponentColor}
            isHost={activeRoom.hostUid === user.uid}
            initialRoom={activeRoom}
            settings={settings}
            soundEngine={soundEngineRef.current}
            onToggleMute={handleToggleMute}
            onOpenSettings={() => setSettingsOpen(true)}
            onMatchFinish={handleMatchFinish}
            onExitHome={() => {
              setActiveRoomCode(null);
              setActiveRoom(null);
              setScreen('home');
            }}
          />
        )}

        {screen === 'result' && matchResult && (
          <ResultScreen
            result={matchResult}
            onRematch={handleRematch}
            onHome={() => {
              setActiveRoomCode(null);
              setScreen('home');
            }}
          />
        )}

        {settingsOpen && (
          <SettingsModal
            settings={settings}
            onChange={setSettings}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
