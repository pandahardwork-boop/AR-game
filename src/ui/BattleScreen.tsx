import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCw, Settings, Home, Volume2, VolumeX } from 'lucide-react';
import { GameConfig } from '../game/GameConfig';
import type {
  BannerKind,
  BattlePhase,
  CameraStatus,
  GameSettings,
  MatchResultSummary,
  TeamColor,
} from '../game/types';
import { WebCameraFrameProvider } from '../camera/CameraFrameProvider';
import { SoundEngine } from '../audio/SoundEngine';
import { BlasterSceneController } from '../render/BlasterScene';
import { EffectsOverlayController } from '../render/EffectsOverlay';
import {
  PersonDetector,
  type DetectedPersonZones,
  type DetectorStatus,
  type HitZoneResult,
} from '../detect/PersonDetector';
import {
  activateRound,
  advanceToNextRound,
  concludeRound,
  pushRoomEvent,
  recordMatchOutcome,
  subscribeRoom,
  subscribeRoomEvents,
  subscribeRoomPlayers,
  updatePlayerState,
  type HitZone,
  type RoomDoc,
} from '../firebase/roomService';

interface BattleScreenProps {
  roomCode: string;
  currentUid: string;
  playerName: string;
  opponentName: string;
  opponentUid: string;
  myColor: TeamColor;
  opponentColor: TeamColor;
  isHost: boolean;
  initialRoom: RoomDoc;
  settings: GameSettings;
  soundEngine: SoundEngine;
  onToggleMute: () => void;
  onOpenSettings: () => void;
  onMatchFinish: (summary: MatchResultSummary) => void;
  onExitHome: () => void;
}

interface FloatingMagPickup {
  id: number;
  xPct: number;
  yPct: number;
}

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function getHpBarClass(hp: number): string {
  if (hp < GameConfig.HP_CRIT_THRESHOLD) return 'bg-red-500';
  if (hp < GameConfig.HP_WARN_THRESHOLD) return 'bg-amber-400';
  return 'bg-white/90';
}

function getHpTextClass(hp: number): string {
  if (hp < GameConfig.HP_CRIT_THRESHOLD) return 'text-red-300';
  if (hp < GameConfig.HP_WARN_THRESHOLD) return 'text-amber-200';
  return 'text-white/90';
}

function RoundDots({
  wins,
  color,
}: {
  wins: number;
  color: TeamColor;
}) {
  const activeClass = color === 'red' ? 'bg-red-500 border-red-300' : 'bg-sky-400 border-sky-200';
  return (
    <div className="flex items-center gap-1">
      {[0, 1].map((idx) => (
        <span
          key={idx}
          className={`w-1.5 h-1.5 rounded-full border ${
            idx < wins ? activeClass : 'bg-transparent border-white/40'
          }`}
        />
      ))}
    </div>
  );
}

export function BattleScreen({
  roomCode,
  currentUid,
  playerName,
  opponentName: initialOpponentName,
  opponentUid,
  myColor,
  opponentColor,
  isHost,
  initialRoom,
  settings,
  soundEngine,
  onToggleMute,
  onOpenSettings,
  onMatchFinish,
  onExitHome,
}: BattleScreenProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const blasterMountRef = useRef<HTMLDivElement | null>(null);
  const fxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const shakeContainerRef = useRef<HTMLDivElement | null>(null);
  const enemyNameplateRef = useRef<HTMLDivElement | null>(null);

  const cameraProviderRef = useRef<WebCameraFrameProvider | null>(null);
  const blasterCtrlRef = useRef<BlasterSceneController | null>(null);
  const fxCtrlRef = useRef<EffectsOverlayController | null>(null);
  const detectorRef = useRef<PersonDetector | null>(null);

  const initialRoundDuration = initialRoom.roundDurationSec || GameConfig.MATCH_TIME_SECONDS;

  // Match & Round UI state
  const [phase, setPhase] = useState<BattlePhase>('countdown');
  const [roundNumber, setRoundNumber] = useState<number>(initialRoom.roundNumber || 1);
  const [hostWins, setHostWins] = useState<number>(initialRoom.hostRoundWins || 0);
  const [guestWins, setGuestWins] = useState<number>(initialRoom.guestRoundWins || 0);
  const [lastRoundWinnerUid, setLastRoundWinnerUid] = useState<string>('');
  const [matchFinishedFlag, setMatchFinishedFlag] = useState<boolean>(false);

  const [countdownVal, setCountdownVal] = useState<number>(GameConfig.COUNTDOWN_SECONDS);
  const [timeRemaining, setTimeRemaining] = useState<number>(initialRoundDuration);
  const [hp, setHp] = useState<number>(GameConfig.MAX_HP);
  const [opponentHp, setOpponentHp] = useState<number>(GameConfig.MAX_HP);
  const [opponentName, setOpponentName] = useState<string>(initialOpponentName);
  const [ammo, setAmmo] = useState<number>(GameConfig.MAGAZINE_SIZE);
  const [spareMags, setSpareMags] = useState<number>(GameConfig.STARTING_SPARE_MAGAZINES);
  const [isReloading, setIsReloading] = useState<boolean>(false);
  const [reloadProgress, setReloadProgress] = useState<number>(0);
  const [isAiming, setIsAiming] = useState<boolean>(false);
  const [isFiringHeld, setIsFiringHeld] = useState<boolean>(false);
  const [banner, setBanner] = useState<BannerKind | null>(null);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [detectorStatus, setDetectorStatus] = useState<DetectorStatus>('loading');
  const [debugZones, setDebugZones] = useState<DetectedPersonZones | null>(null);
  const [debugHit, setDebugHit] = useState<HitZoneResult | null>(null);
  const [targetZone, setTargetZone] = useState<HitZone>('none');
  const [magPickup, setMagPickup] = useState<FloatingMagPickup | null>(null);
  const [hitMarkerKey, setHitMarkerKey] = useState<number>(0);
  const [hurtFlashKey, setHurtFlashKey] = useState<number>(0);
  const [comboText, setComboText] = useState<{ key: number; damage: number; headshot: boolean } | null>(null);

  // Refs (avoid stale closures & prevent setState-in-render side effects)
  const phaseRef = useRef<BattlePhase>(phase);
  const currentRoundRef = useRef<number>(roundNumber);
  const hostWinsRef = useRef<number>(hostWins);
  const guestWinsRef = useRef<number>(guestWins);
  const roomDurationRef = useRef<number>(initialRoundDuration);
  const roomStatusRef = useRef<RoomDoc['status']>(initialRoom.status);
  const hpRef = useRef<number>(hp);
  const oppHpRef = useRef<number>(opponentHp);
  const ammoRef = useRef<number>(ammo);
  const spareMagsRef = useRef<number>(spareMags);
  const isReloadingRef = useRef<boolean>(isReloading);
  const isAimingRef = useRef<boolean>(isAiming);
  const magPickupRef = useRef<FloatingMagPickup | null>(magPickup);
  const shotsRef = useRef<number>(0);
  const hitsRef = useRef<number>(0);
  const headshotsRef = useRef<number>(0);
  const damageRef = useRef<number>(0);
  const lastShotMsRef = useRef<number>(0);
  const lastDamageTakenMsRef = useRef<number>(0);
  const lastLocalHitMsRef = useRef<number>(0);
  const lastMissBannerMsRef = useRef<number>(0);
  const lastMissWriteMsRef = useRef<number>(0);
  const lastShotSoundWriteMsRef = useRef<number>(0);
  const latestOppDamageRef = useRef<number>(0);
  const appliedOppDamageRef = useRef<number>(0);
  const prevTargetZoneRef = useRef<HitZone>('none');
  const comboTotalRef = useRef<number>(0);
  const comboTimerRef = useRef<number>(0);
  const reloadStartMsRef = useRef<number>(0);
  const reloadTimerRef = useRef<number>(0);
  const autoReloadDelayRef = useRef<number>(0);
  const reloadRafRef = useRef<number>(0);
  const fireHoldIntervalRef = useRef<number>(0);
  const magSpawnTimerRef = useRef<number>(0);
  const bannerTimerRef = useRef<number>(0);
  const shakeRef = useRef<number>(0);
  const shakeRafRef = useRef<number>(0);
  const roundEndedRef = useRef<boolean>(false);
  const roundResetDoneForRef = useRef<number>(0);
  const oppSawPositiveInRoundRef = useRef<boolean>(false);
  const roundActiveSinceMsRef = useRef<number>(0);
  const matchFinishedRef = useRef<boolean>(false);
  const finishTimerRef = useRef<number>(0);
  const advanceTimerRef = useRef<number>(0);
  const seenEventsRef = useRef<Set<string>>(new Set());
  const eventSeqRef = useRef<number>(0);

  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => { currentRoundRef.current = roundNumber; }, [roundNumber]);
  useEffect(() => { hostWinsRef.current = hostWins; }, [hostWins]);
  useEffect(() => { guestWinsRef.current = guestWins; }, [guestWins]);
  useEffect(() => { hpRef.current = hp; }, [hp]);
  useEffect(() => { oppHpRef.current = opponentHp; }, [opponentHp]);
  useEffect(() => {
    ammoRef.current = ammo;
    blasterCtrlRef.current?.setAmmoRatio(ammo / GameConfig.MAGAZINE_SIZE);
  }, [ammo]);
  useEffect(() => { spareMagsRef.current = spareMags; }, [spareMags]);
  useEffect(() => { isReloadingRef.current = isReloading; }, [isReloading]);
  useEffect(() => { isAimingRef.current = isAiming; }, [isAiming]);
  useEffect(() => { magPickupRef.current = magPickup; }, [magPickup]);

  const showBanner = useCallback((msg: BannerKind | null, autoClearMs = 0) => {
    if (bannerTimerRef.current) {
      window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = 0;
    }
    setBanner(msg);
    if (msg && autoClearMs > 0) {
      bannerTimerRef.current = window.setTimeout(() => {
        setBanner((cur) => (cur === msg ? null : cur));
      }, autoClearMs);
    }
  }, []);

  const stopFireHold = useCallback(() => {
    if (fireHoldIntervalRef.current) {
      window.clearInterval(fireHoldIntervalRef.current);
      fireHoldIntervalRef.current = 0;
    }
    setIsFiringHeld(false);
  }, []);

  const clearReloadTimers = useCallback(() => {
    if (reloadTimerRef.current) {
      window.clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = 0;
    }
    if (autoReloadDelayRef.current) {
      window.clearTimeout(autoReloadDelayRef.current);
      autoReloadDelayRef.current = 0;
    }
    if (reloadRafRef.current) {
      cancelAnimationFrame(reloadRafRef.current);
      reloadRafRef.current = 0;
    }
    isReloadingRef.current = false;
    setIsReloading(false);
    setReloadProgress(0);
  }, []);

  const collectMagPickup = useCallback(() => {
    if (!magPickupRef.current) return;
    if (spareMagsRef.current >= GameConfig.MAX_SPARE_MAGAZINES) {
      setMagPickup(null);
      return;
    }
    magPickupRef.current = null;
    setMagPickup(null);
    const nextSpare = Math.min(GameConfig.MAX_SPARE_MAGAZINES, spareMagsRef.current + 1);
    spareMagsRef.current = nextSpare;
    setSpareMags(nextSpare);
    soundEngine.play('pickup');
    showBanner(GameConfig.BANNERS.PICKUP_MAG, 1600);
  }, [showBanner, soundEngine]);

  const resetLocalStateForRound = useCallback(
    (roundNum: number) => {
      if (roundResetDoneForRef.current === roundNum) return;
      roundResetDoneForRef.current = roundNum;

      stopFireHold();
      clearReloadTimers();
      if (comboTimerRef.current) {
        window.clearTimeout(comboTimerRef.current);
        comboTimerRef.current = 0;
      }
      comboTotalRef.current = 0;
      setComboText(null);
      setMagPickup(null);
      if (enemyNameplateRef.current) {
        enemyNameplateRef.current.style.opacity = '0';
      }
      showBanner(null);

      roundEndedRef.current = false;
      oppSawPositiveInRoundRef.current = false;
      lastDamageTakenMsRef.current = 0;
      lastLocalHitMsRef.current = 0;
      appliedOppDamageRef.current = latestOppDamageRef.current;
      prevTargetZoneRef.current = 'none';

      hpRef.current = GameConfig.MAX_HP;
      setHp(GameConfig.MAX_HP);
      oppHpRef.current = GameConfig.MAX_HP;
      setOpponentHp(GameConfig.MAX_HP);
      ammoRef.current = GameConfig.MAGAZINE_SIZE;
      setAmmo(GameConfig.MAGAZINE_SIZE);
      spareMagsRef.current = GameConfig.STARTING_SPARE_MAGAZINES;
      setSpareMags(GameConfig.STARTING_SPARE_MAGAZINES);
      setTimeRemaining(roomDurationRef.current);
      setTargetZone('none');
      setIsAiming(false);
      blasterCtrlRef.current?.setAiming(false);

      void updatePlayerState(roomCode, { hp: GameConfig.MAX_HP });
    },
    [clearReloadTimers, roomCode, showBanner, stopFireHold],
  );

  const finalizeMatch = useCallback(
    (winnerUid: string, finalHostWins: number, finalGuestWins: number) => {
      if (matchFinishedRef.current) return;
      matchFinishedRef.current = true;
      stopFireHold();

      const myWins = isHost ? finalHostWins : finalGuestWins;
      const oppWins = isHost ? finalGuestWins : finalHostWins;

      let outcome: 'win' | 'lose' | 'draw' = 'draw';
      if (winnerUid === currentUid) outcome = 'win';
      else if (winnerUid && winnerUid !== 'draw') outcome = 'lose';
      else if (myWins > oppWins) outcome = 'win';
      else if (oppWins > myWins) outcome = 'lose';

      void recordMatchOutcome(outcome === 'win');

      onMatchFinish({
        outcome,
        playerName: playerName.trim() || 'YOU',
        opponentName,
        myColor,
        opponentColor,
        myRoundWins: myWins,
        opponentRoundWins: oppWins,
        shotsFired: shotsRef.current,
        hits: hitsRef.current,
        headshots: headshotsRef.current,
        damageDealt: damageRef.current,
        roomCode,
      });
    },
    [currentUid, isHost, myColor, onMatchFinish, opponentColor, opponentName, playerName, roomCode, stopFireHold],
  );

  const triggerRoundEnd = useCallback(
    (forcedWinnerUid?: string) => {
      if (roundEndedRef.current || matchFinishedRef.current) return;
      roundEndedRef.current = true;
      stopFireHold();
      clearReloadTimers();
      setIsAiming(false);
      blasterCtrlRef.current?.setAiming(false);

      let winnerUid = forcedWinnerUid;
      if (!winnerUid) {
        if (hpRef.current > oppHpRef.current) winnerUid = currentUid;
        else if (oppHpRef.current > hpRef.current) winnerUid = opponentUid || 'draw';
        else winnerUid = 'draw';
      }

      void concludeRound(roomCode, currentRoundRef.current, winnerUid);
    },
    [clearReloadTimers, currentUid, opponentUid, roomCode, stopFireHold],
  );

  const triggerScreenShake = useCallback((intensity: number) => {
    shakeRef.current = Math.min(1.6, shakeRef.current + intensity);
    if (shakeRafRef.current) return;

    const step = () => {
      const el = shakeContainerRef.current;
      if (!el || shakeRef.current <= 0.02) {
        if (el) el.style.transform = 'translate3d(0,0,0)';
        shakeRef.current = 0;
        shakeRafRef.current = 0;
        return;
      }
      const mag = shakeRef.current * 6.5;
      const sx = (Math.random() - 0.5) * mag * 2;
      const sy = (Math.random() - 0.5) * mag * 1.5;
      el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
      shakeRef.current *= 0.8;
      shakeRafRef.current = requestAnimationFrame(step);
    };
    shakeRafRef.current = requestAnimationFrame(step);
  }, []);

  // Reset Round 1 on mount
  useEffect(() => {
    resetLocalStateForRound(initialRoom.roundNumber || 1);
  }, [initialRoom.roundNumber, resetLocalStateForRound]);

  // Mount Three.js tactical pistol + pooled FX canvas
  useEffect(() => {
    if (!blasterMountRef.current || !fxCanvasRef.current) return;
    const blaster = new BlasterSceneController(blasterMountRef.current, {
      onScreenShake: triggerScreenShake,
    });
    blaster.setAimSensitivity(settings.aimSensitivity);
    blaster.setAmmoRatio(1);
    blasterCtrlRef.current = blaster;

    const fx = new EffectsOverlayController(fxCanvasRef.current);
    fxCtrlRef.current = fx;

    return () => {
      blaster.dispose();
      blasterCtrlRef.current = null;
      fx.dispose();
      fxCtrlRef.current = null;
      if (shakeRafRef.current) cancelAnimationFrame(shakeRafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [triggerScreenShake]);

  useEffect(() => {
    blasterCtrlRef.current?.setAimSensitivity(settings.aimSensitivity);
  }, [settings.aimSensitivity]);

  // Mount rear camera & MediaPipe Pose person detector
  useEffect(() => {
    const provider = new WebCameraFrameProvider();
    cameraProviderRef.current = provider;
    const detector = new PersonDetector();
    detectorRef.current = detector;

    let cancelled = false;
    void detector.init().then((st) => {
      if (!cancelled) setDetectorStatus(st);
    });

    if (!settings.preferCamera || !videoRef.current) {
      setCameraStatus('fallback');
    } else {
      setCameraStatus('requesting');
      void provider.start(videoRef.current).then((status) => {
        if (!cancelled) setCameraStatus(status);
      });
    }

    return () => {
      cancelled = true;
      provider.stop();
      cameraProviderRef.current = null;
      detector.dispose();
      detectorRef.current = null;
    };
  }, [settings.preferCamera]);

  // Periodically spawn a floating AR magazine pickup in the room when spareMags < max (matches video 00:07–00:11)
  useEffect(() => {
    if (phase !== 'playing') return;
    if (magPickup || spareMags >= GameConfig.MAX_SPARE_MAGAZINES) return;

    magSpawnTimerRef.current = window.setTimeout(() => {
      if (phaseRef.current !== 'playing' || spareMagsRef.current >= GameConfig.MAX_SPARE_MAGAZINES) {
        return;
      }
      const xPct = 22 + Math.random() * 56;
      const yPct = 26 + Math.random() * 36;
      setMagPickup({ id: Date.now(), xPct, yPct });
    }, spareMags === 0 ? 2200 : 11000);

    return () => {
      if (magSpawnTimerRef.current) {
        window.clearTimeout(magSpawnTimerRef.current);
        magSpawnTimerRef.current = 0;
      }
    };
  }, [magPickup, phase, spareMags]);

  // Shared helper to run real person detection evaluation on current crosshair
  const evaluateCurrentCrosshair = useCallback((): HitZoneResult => {
    const detector = detectorRef.current;
    const root = rootRef.current;
    if (!detector || !root) {
      return {
        zone: 'none',
        damage: 0,
        confidence: 0,
        poseConfidence: 0,
        enemyColorScore: 0,
        ownColorScore: 0,
        colorVerified: true,
      };
    }

    const viewW = root.clientWidth || window.innerWidth;
    const viewH = root.clientHeight || window.innerHeight;
    return detector.evaluateCrosshairHit(viewW * 0.5, viewH * 0.5);
  }, []);

  // Adaptive non-overlapping on-device person detection loop (never freezes taps/FIRE on mobile!)
  useEffect(() => {
    if (phase !== 'playing' || cameraStatus !== 'active') {
      if (prevTargetZoneRef.current !== 'none') {
        prevTargetZoneRef.current = 'none';
        setTargetZone('none');
      }
      if (enemyNameplateRef.current) {
        enemyNameplateRef.current.style.opacity = '0';
      }
      setDebugZones(null);
      setDebugHit(null);
      return;
    }

    let cancelled = false;
    let timerId = 0;

    const runStep = () => {
      if (cancelled) return;
      const t0 = performance.now();
      const video = videoRef.current;
      const detector = detectorRef.current;
      const root = rootRef.current;

      if (video && detector && root) {
        const viewW = root.clientWidth || window.innerWidth;
        const viewH = root.clientHeight || window.innerHeight;
        const zoom = isAimingRef.current ? GameConfig.AIM_ZOOM_SCALE : 1;

        const zones = detector.detectFrame(video, viewW, viewH, zoom);
        const hit = evaluateCurrentCrosshair();

        if (hit.zone !== prevTargetZoneRef.current) {
          prevTargetZoneRef.current = hit.zone;
          setTargetZone(hit.zone);
        }

        // Direct DOM update for floating red enemy nameplate — ZERO React re-renders!
        const plate = enemyNameplateRef.current;
        if (plate) {
          if (zones?.head) {
            const x = Math.max(48, Math.min(viewW - 48, zones.head.cx));
            const y = Math.max(44, zones.head.cy - zones.head.r - 16);
            plate.style.transform = `translate3d(${x.toFixed(0)}px, ${y.toFixed(0)}px, 0) translate(-50%, -100%)`;
            plate.style.opacity = '1';
          } else if (zones && zones.torso.length >= 2) {
            const topX = (zones.torso[0].x + zones.torso[1].x) * 0.5;
            const topY = Math.min(zones.torso[0].y, zones.torso[1].y);
            const x = Math.max(48, Math.min(viewW - 48, topX));
            const y = Math.max(44, topY - 24);
            plate.style.transform = `translate3d(${x.toFixed(0)}px, ${y.toFixed(0)}px, 0) translate(-50%, -100%)`;
            plate.style.opacity = '1';
          } else {
            plate.style.opacity = '0';
          }
        }

        if (settings.debugOverlay) {
          setDebugZones(zones);
          setDebugHit(hit);
        }
      }

      const elapsed = performance.now() - t0;
      const delayMs = Math.max(55, Math.min(180, elapsed * 0.75 + 25));
      timerId = window.setTimeout(runStep, delayMs);
    };

    timerId = window.setTimeout(runStep, 40);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [cameraStatus, evaluateCurrentCrosshair, phase, settings.debugOverlay]);

  // Firestore real-time Best-of-3 sync
  useEffect(() => {
    const unsubRoom = subscribeRoom(roomCode, (r) => {
      if (!r || matchFinishedRef.current) return;

      roomStatusRef.current = r.status;
      roomDurationRef.current = r.roundDurationSec || GameConfig.MATCH_TIME_SECONDS;
      currentRoundRef.current = r.roundNumber;
      hostWinsRef.current = r.hostRoundWins;
      guestWinsRef.current = r.guestRoundWins;

      setRoundNumber(r.roundNumber);
      setHostWins(r.hostRoundWins);
      setGuestWins(r.guestRoundWins);
      setLastRoundWinnerUid(r.lastRoundWinnerUid);

      if (r.status === 'finished') {
        stopFireHold();
        setMatchFinishedFlag(true);
        setPhase('intermission');
        if (!finishTimerRef.current) {
          finishTimerRef.current = window.setTimeout(() => {
            finalizeMatch(r.winnerUid, r.hostRoundWins, r.guestRoundWins);
          }, 2100);
        }
        return;
      }

      if (r.roundPhase === 'countdown') {
        if (advanceTimerRef.current) {
          window.clearTimeout(advanceTimerRef.current);
          advanceTimerRef.current = 0;
        }
        resetLocalStateForRound(r.roundNumber);
        setPhase((cur) => (cur === 'paused' ? 'paused' : 'countdown'));
      } else if (r.roundPhase === 'active') {
        if (phaseRef.current === 'countdown' || phaseRef.current === 'intermission') {
          roundActiveSinceMsRef.current = performance.now();
          setPhase('playing');
          soundEngine.play('go');
          blasterCtrlRef.current?.triggerDraw();
        }
      } else if (r.roundPhase === 'intermission') {
        stopFireHold();
        clearReloadTimers();
        setIsAiming(false);
        blasterCtrlRef.current?.setAiming(false);
        setPhase('intermission');

        if (!advanceTimerRef.current) {
          const delayMs = isHost
            ? GameConfig.ROUND_INTERMISSION_SECONDS * 1000
            : (GameConfig.ROUND_INTERMISSION_SECONDS + 1.2) * 1000;
          advanceTimerRef.current = window.setTimeout(() => {
            advanceTimerRef.current = 0;
            if (roomStatusRef.current === 'playing') {
              void advanceToNextRound(roomCode, r.roundNumber);
            }
          }, delayMs);
        }
      }
    });

    const unsubPlayers = subscribeRoomPlayers(roomCode, (map) => {
      const oppKey =
        opponentUid && map[opponentUid]
          ? opponentUid
          : Object.keys(map).find((k) => k !== currentUid);
      if (oppKey && map[oppKey]) {
        const opp = map[oppKey];
        setOpponentName(opp.displayName);

        // Single-source-of-truth incoming damage via cumulative opp.damageDealt delta!
        // Never drops hits, never overflows event queues, never double-counts.
        const oppDmgTotal = Number(opp.damageDealt) || 0;
        if (oppDmgTotal > latestOppDamageRef.current) {
          latestOppDamageRef.current = oppDmgTotal;
        }

        if (
          phaseRef.current === 'countdown' ||
          phaseRef.current === 'intermission' ||
          roundEndedRef.current
        ) {
          // Outside active play, sync baseline so prior-round damage never bleeds into next round
          appliedOppDamageRef.current = latestOppDamageRef.current;
        } else if (oppDmgTotal > appliedOppDamageRef.current) {
          const dmgDelta = oppDmgTotal - appliedOppDamageRef.current;
          appliedOppDamageRef.current = oppDmgTotal;

          soundEngine.play('hurt');
          setHurtFlashKey((k) => k + 1);
          triggerScreenShake(1.15);
          lastDamageTakenMsRef.current = performance.now();

          const nextHp = Math.max(0, hpRef.current - dmgDelta);
          hpRef.current = nextHp;
          setHp(nextHp);
          void updatePlayerState(roomCode, { hp: nextHp });

          if (nextHp === 0) {
            triggerRoundEnd(opponentUid || 'draw');
            return;
          }
        }

        // Sync opponent HP cleanly without overriding fresh optimistic hits for ~1.4s
        const nowMs = performance.now();
        if (opp.hp > 0) {
          oppSawPositiveInRoundRef.current = true;
        }
        const localHitRecent = nowMs - lastLocalHitMsRef.current < 1400;
        if (!localHitRecent || opp.hp <= 0 || opp.hp < oppHpRef.current) {
          oppHpRef.current = opp.hp;
          setOpponentHp(opp.hp);
        }

        const safeToCheckKo =
          oppSawPositiveInRoundRef.current ||
          nowMs - roundActiveSinceMsRef.current > 1800;

        if (
          phaseRef.current === 'playing' &&
          safeToCheckKo &&
          opp.hp <= 0 &&
          !roundEndedRef.current
        ) {
          triggerRoundEnd(currentUid);
        }
      }
    });

    // Events channel is lightweight audio-only for remote gunshots (damage uses opp.damageDealt above)
    const unsubEvents = subscribeRoomEvents(roomCode, (ev) => {
      if (seenEventsRef.current.has(ev.id)) return;
      seenEventsRef.current.add(ev.id);
      if (ev.fromUid === currentUid) return;
      if (ev.roundNumber !== currentRoundRef.current) return;
      if (phaseRef.current !== 'playing' || roundEndedRef.current) return;
      if (ev.type === 'shot') {
        soundEngine.play('shot');
      }
    });

    const onUnload = () => {
      void updatePlayerState(roomCode, { connected: false });
    };
    window.addEventListener('beforeunload', onUnload);

    return () => {
      unsubRoom();
      unsubPlayers();
      unsubEvents();
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [
    clearReloadTimers,
    currentUid,
    finalizeMatch,
    isHost,
    opponentUid,
    resetLocalStateForRound,
    roomCode,
    soundEngine,
    stopFireHold,
    triggerRoundEnd,
    triggerScreenShake,
  ]);

  // Health regen (12 HP/s capped at 400 after 3s out of combat)
  useEffect(() => {
    if (phase !== 'playing') return;
    const id = window.setInterval(() => {
      if (hpRef.current <= 0 || hpRef.current >= GameConfig.REGEN_CAP || roundEndedRef.current) {
        return;
      }
      if (performance.now() - lastDamageTakenMsRef.current < GameConfig.REGEN_DELAY_SECONDS * 1000) {
        return;
      }
      const prev = hpRef.current;
      const next = Math.min(GameConfig.REGEN_CAP, prev + Math.round(GameConfig.REGEN_PER_SECOND * 0.5));
      if (next !== prev) {
        hpRef.current = next;
        setHp(next);
        void updatePlayerState(roomCode, { hp: next });
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [phase, roomCode]);

  // Per-round Countdown (3 - 2 - 1)
  useEffect(() => {
    if (phase !== 'countdown') return;
    setCountdownVal(GameConfig.COUNTDOWN_SECONDS);
    soundEngine.play('countdown');

    let current = GameConfig.COUNTDOWN_SECONDS;
    const roundAtStart = currentRoundRef.current;
    const interval = window.setInterval(() => {
      current -= 1;
      if (current > 0) {
        setCountdownVal(current);
        soundEngine.play('countdown');
      } else {
        window.clearInterval(interval);
        setCountdownVal(0);
        roundActiveSinceMsRef.current = performance.now();
        setPhase('playing');
        soundEngine.play('go');
        blasterCtrlRef.current?.triggerDraw();
        void activateRound(roomCode, roundAtStart);
      }
    }, 900);

    return () => window.clearInterval(interval);
  }, [phase, roomCode, roundNumber, soundEngine]);

  // Round timer
  useEffect(() => {
    if (phase !== 'playing') return;
    const id = window.setInterval(() => {
      setTimeRemaining((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  // Separate effect for time-up
  useEffect(() => {
    if (phase === 'playing' && timeRemaining === 0 && !roundEndedRef.current) {
      triggerRoundEnd();
    }
  }, [phase, timeRemaining, triggerRoundEnd]);

  useEffect(() => {
    return () => {
      stopFireHold();
      clearReloadTimers();
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
      if (comboTimerRef.current) window.clearTimeout(comboTimerRef.current);
      if (finishTimerRef.current) window.clearTimeout(finishTimerRef.current);
      if (advanceTimerRef.current) window.clearTimeout(advanceTimerRef.current);
      if (magSpawnTimerRef.current) window.clearTimeout(magSpawnTimerRef.current);
    };
  }, [clearReloadTimers, stopFireHold]);

  // Reload function (manual icon OR auto-reload)
  const startReload = useCallback(
    (freeReserve = false) => {
      if (phaseRef.current !== 'playing' || roundEndedRef.current) return;
      if (isReloadingRef.current) return;
      if (ammoRef.current >= GameConfig.MAGAZINE_SIZE) return;
      if (!freeReserve && spareMagsRef.current <= 0) {
        showBanner(GameConfig.BANNERS.SCAN_FLOOR, 2000);
        return;
      }

      stopFireHold();
      isReloadingRef.current = true;
      setIsReloading(true);
      setReloadProgress(0);
      reloadStartMsRef.current = performance.now();
      soundEngine.play('reload');
      blasterCtrlRef.current?.triggerReload();

      const tickProgress = () => {
        const elapsed = performance.now() - reloadStartMsRef.current;
        const p = Math.min(1, elapsed / GameConfig.RELOAD_MS);
        setReloadProgress(p);
        if (p < 1 && isReloadingRef.current) {
          reloadRafRef.current = requestAnimationFrame(tickProgress);
        }
      };
      reloadRafRef.current = requestAnimationFrame(tickProgress);

      reloadTimerRef.current = window.setTimeout(() => {
        isReloadingRef.current = false;
        setIsReloading(false);
        setReloadProgress(0);
        ammoRef.current = GameConfig.MAGAZINE_SIZE;
        setAmmo(GameConfig.MAGAZINE_SIZE);
        if (!freeReserve) {
          const nextSpare = Math.max(0, spareMagsRef.current - 1);
          spareMagsRef.current = nextSpare;
          setSpareMags(nextSpare);
        }
      }, GameConfig.RELOAD_MS);
    },
    [showBanner, soundEngine, stopFireHold],
  );

  const registerLocalHitFeedback = useCallback(
    (zone: HitZone, damage: number) => {
      const isHead = zone === 'head';
      soundEngine.play('hit');
      setHitMarkerKey((k) => k + 1);

      const root = rootRef.current;
      const cx = (root?.clientWidth || window.innerWidth) * 0.5;
      const cy = (root?.clientHeight || window.innerHeight) * 0.5;
      fxCtrlRef.current?.spawnHitEffect(cx, cy, isHead);

      comboTotalRef.current += damage;
      if (comboTimerRef.current) window.clearTimeout(comboTimerRef.current);
      comboTimerRef.current = window.setTimeout(() => {
        comboTotalRef.current = 0;
        setComboText(null);
      }, GameConfig.COMBO_RESET_MS);
      setComboText({ key: Date.now() + Math.random(), damage: comboTotalRef.current, headshot: isHead });

      hitsRef.current += 1;
      if (isHead) headshotsRef.current += 1;
      damageRef.current += damage;
    },
    [soundEngine],
  );

  // FIRE — rapid shot, damages any real detected person in camera; empty wall shows KEEP THE PLAYER IN VIEW
  const handleFire = useCallback(() => {
    if (phaseRef.current !== 'playing' || roundEndedRef.current) return;
    if (isReloadingRef.current) return;

    const now = performance.now();
    if (now - lastShotMsRef.current < GameConfig.MIN_MS_BETWEEN_SHOTS) return;

    if (ammoRef.current <= 0) {
      soundEngine.play('empty');
      blasterCtrlRef.current?.triggerEmpty();
      if (spareMagsRef.current > 0) {
        startReload(false);
      } else {
        showBanner(GameConfig.BANNERS.SCAN_FLOOR, 2000);
        if (!autoReloadDelayRef.current) {
          autoReloadDelayRef.current = window.setTimeout(() => {
            autoReloadDelayRef.current = 0;
            startReload(true);
          }, 2200);
        }
      }
      return;
    }

    lastShotMsRef.current = now;
    const nextAmmo = ammoRef.current - 1;
    ammoRef.current = nextAmmo;
    setAmmo(nextAmmo);
    shotsRef.current += 1;

    soundEngine.play('shot');
    blasterCtrlRef.current?.triggerFire();

    const root = rootRef.current;
    const rw = root?.clientWidth || window.innerWidth;
    const rh = root?.clientHeight || window.innerHeight;
    const muzzle = blasterCtrlRef.current?.getMuzzleScreenPos() ?? { x: rw * 0.56, y: rh * 0.62 };
    const eject = blasterCtrlRef.current?.getEjectionScreenPos() ?? { x: rw * 0.66, y: rh * 0.64 };
    fxCtrlRef.current?.spawnFireEffect(muzzle.x, muzzle.y, eject.x, eject.y);

    // Check if aiming right at floating AR magazine pickup to collect it!
    const pickup = magPickupRef.current;
    if (pickup) {
      const px = (pickup.xPct / 100) * rw;
      const py = (pickup.yPct / 100) * rh;
      if (Math.hypot(px - rw * 0.5, py - rh * 0.5) < Math.min(rw, rh) * 0.14) {
        collectMagPickup();
      }
    }

    // Real MediaPipe Pose hit check (any shirt color works!)
    const hitResult = evaluateCurrentCrosshair();
    const isHit = hitResult.zone !== 'none' && hitResult.damage > 0;
    if (isHit) {
      lastLocalHitMsRef.current = now;
      // Optimistically update opponent HP immediately so shooter sees 500 -> 0 live with ZERO lag!
      const nextOppHp = Math.max(0, oppHpRef.current - hitResult.damage);
      oppHpRef.current = nextOppHp;
      setOpponentHp(nextOppHp);

      registerLocalHitFeedback(hitResult.zone, hitResult.damage);

      // Send authoritative hit damage immediately (single Firestore write!)
      void updatePlayerState(roomCode, {
        shotsFired: shotsRef.current,
        hits: hitsRef.current,
        headshots: headshotsRef.current,
        damageDealt: damageRef.current,
      });
    } else {
      if (now - lastMissBannerMsRef.current > 1100) {
        lastMissBannerMsRef.current = now;
        const freshZones = detectorRef.current?.getFreshZones();
        if (freshZones && freshZones.confidence > 0.15 && freshZones.confidence < 0.52) {
          showBanner(GameConfig.BANNERS.TARGET_UNCLEAR, 1500);
        } else {
          showBanner(GameConfig.BANNERS.KEEP_IN_VIEW, 1400);
        }
      }

      // Throttle missed-shot stat updates to avoid spamming Firestore during rapid bursts
      if (now - lastMissWriteMsRef.current > 600) {
        lastMissWriteMsRef.current = now;
        void updatePlayerState(roomCode, {
          shotsFired: shotsRef.current,
        });
      }
    }

    // Throttle remote gunshot sound events so Firestore stays lightning-fast
    if (isHit || now - lastShotSoundWriteMsRef.current > 450) {
      lastShotSoundWriteMsRef.current = now;
      eventSeqRef.current += 1;
      void pushRoomEvent(roomCode, {
        type: 'shot',
        zone: hitResult.zone,
        damage: 0,
        roundNumber: currentRoundRef.current,
        seq: eventSeqRef.current,
      });
    }

    // Low ammo floor scan warning
    if (nextAmmo === GameConfig.LOW_AMMO_THRESHOLD && spareMagsRef.current === 0) {
      showBanner(GameConfig.BANNERS.SCAN_FLOOR, 2000);
    }

    // Auto-reload after shot 17 (keeps video's smooth flow without getting stuck)
    if (nextAmmo === 0 && GameConfig.AUTO_RELOAD) {
      stopFireHold();
      if (autoReloadDelayRef.current) window.clearTimeout(autoReloadDelayRef.current);
      if (spareMagsRef.current > 0) {
        autoReloadDelayRef.current = window.setTimeout(() => {
          autoReloadDelayRef.current = 0;
          startReload(false);
        }, 180);
      } else {
        showBanner(GameConfig.BANNERS.SCAN_FLOOR, 2100);
        autoReloadDelayRef.current = window.setTimeout(() => {
          autoReloadDelayRef.current = 0;
          startReload(true);
        }, 2100);
      }
    }
  }, [collectMagPickup, evaluateCurrentCrosshair, registerLocalHitFeedback, roomCode, showBanner, soundEngine, startReload, stopFireHold]);

  const startFireHold = useCallback(() => {
    setIsFiringHeld(true);
    handleFire();
    if (fireHoldIntervalRef.current) window.clearInterval(fireHoldIntervalRef.current);
    fireHoldIntervalRef.current = window.setInterval(() => {
      handleFire();
    }, GameConfig.MIN_MS_BETWEEN_SHOTS + 10);
  }, [handleFire]);

  const setAimState = useCallback((aiming: boolean) => {
    setIsAiming(aiming);
    blasterCtrlRef.current?.setAiming(aiming);
  }, []);

  const handlePauseToggle = useCallback(() => {
    stopFireHold();
    setAimState(false);
    setPhase((cur) => {
      if (cur === 'playing') return 'paused';
      if (cur === 'paused') return 'playing';
      return cur;
    });
  }, [setAimState, stopFireHold]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handlePauseToggle();
        return;
      }
      if (phaseRef.current !== 'playing') return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        startFireHold();
      } else if ((e.key === 'r' || e.key === 'R') && !e.repeat) {
        e.preventDefault();
        startReload(false);
      } else if (e.key === 'Shift') {
        setAimState(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') stopFireHold();
      if (e.key === 'Shift') setAimState(false);
    };
    const onBlur = () => {
      stopFireHold();
      setAimState(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [handlePauseToggle, setAimState, startFireHold, startReload, stopFireHold]);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const root = rootRef.current;
    if (!root) return;
    const rect = root.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    blasterCtrlRef.current?.setSwayTarget(nx, ny);
  }, []);

  const myWins = isHost ? hostWins : guestWins;
  const oppWins = isHost ? guestWins : hostWins;
  const hpPct = Math.max(0, Math.min(100, (hp / GameConfig.MAX_HP) * 100));
  const vignetteStrength = Math.max(0, (1 - hpPct / 100) * 0.72);
  const displayName = playerName.trim() || 'YOU';
  const lockedOnEnemy = targetZone !== 'none';

  const myColorLabel = myColor === 'red' ? 'RED' : 'BLUE';
  const oppColorLabel = opponentColor === 'red' ? 'RED' : 'BLUE';
  const myTagClass = myColor === 'red' ? 'text-red-400' : 'text-sky-400';
  const oppTagClass = opponentColor === 'red' ? 'text-red-400' : 'text-sky-400';

  const roundResultTitle =
    lastRoundWinnerUid === currentUid
      ? `ROUND ${roundNumber} WON`
      : lastRoundWinnerUid === 'draw'
        ? `ROUND ${roundNumber} DRAW`
        : `ROUND ${roundNumber} LOST`;

  const roundResultColor =
    lastRoundWinnerUid === currentUid
      ? 'text-emerald-400'
      : lastRoundWinnerUid === 'draw'
        ? 'text-amber-300'
        : 'text-red-400';

  return (
    <div
      ref={rootRef}
      className="relative w-full h-full overflow-hidden bg-[#0B0F14]"
      onPointerMove={handlePointerMove}
    >
      <div ref={shakeContainerRef} className="absolute inset-0 will-change-transform">
        {/* Live rear camera (fullscreen unobstructed) */}
        <div
          className="absolute inset-0 transition-transform duration-200 ease-out will-change-transform"
          style={{
            transform: isAiming ? `scale(${GameConfig.AIM_ZOOM_SCALE})` : 'scale(1)',
          }}
        >
          <img
            src={GameConfig.FALLBACK_ROOM_IMAGE}
            alt="Room fallback"
            referrerPolicy="no-referrer"
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
              cameraStatus === 'active' ? 'opacity-0' : 'opacity-100'
            }`}
          />
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
              cameraStatus === 'active' ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </div>

        {/* Optional debug pose zones */}
        {settings.debugOverlay && debugZones && (
          <svg className="pointer-events-none absolute inset-0 w-full h-full z-10">
            {debugZones.torso.length >= 3 && (
              <polygon
                points={debugZones.torso.map((p) => `${p.x},${p.y}`).join(' ')}
                fill={targetZone !== 'none' ? 'rgba(16,185,129,0.22)' : 'rgba(56,189,248,0.16)'}
                stroke={targetZone !== 'none' ? '#10B981' : '#38BDF8'}
                strokeWidth="2"
              />
            )}
            {debugZones.limbs.map((seg, i) => (
              <line
                key={i}
                x1={seg.a.x}
                y1={seg.a.y}
                x2={seg.b.x}
                y2={seg.b.y}
                stroke="rgba(250,204,21,0.55)"
                strokeWidth={seg.width}
                strokeLinecap="round"
              />
            ))}
            {debugZones.head && (
              <circle
                cx={debugZones.head.cx}
                cy={debugZones.head.cy}
                r={debugZones.head.r}
                fill="rgba(239,68,68,0.22)"
                stroke="#EF4444"
                strokeWidth="2.5"
              />
            )}
          </svg>
        )}

        {/* Red damage edge vignette */}
        <div
          className="pointer-events-none absolute inset-0 transition-opacity duration-200"
          style={{
            opacity: vignetteStrength,
            background:
              'radial-gradient(circle at center, transparent 42%, rgba(190, 18, 28, 0.85) 100%)',
          }}
        />

        {/* Deep full-screen red hurt flash (matches video 00:03, 00:37) */}
        {hurtFlashKey > 0 && (
          <div
            key={hurtFlashKey}
            className="pointer-events-none absolute inset-0 bg-red-700/68 animate-damage-flash z-20"
          />
        )}

        {/* 3D Tactical Pistol & Two Gloved Hands */}
        <div ref={blasterMountRef} className="pointer-events-none absolute inset-0 z-10" />

        {/* Pooled 2D Effects (muzzle flash, cyan tracer, brass casings, sparks) */}
        <canvas ref={fxCanvasRef} className="pointer-events-none absolute inset-0 z-20" />
      </div>

      {/* Floating Red Enemy Nameplate above detected person's head (direct DOM ref = 0 re-renders!) */}
      <div
        ref={enemyNameplateRef}
        className="pointer-events-none absolute left-0 top-0 z-[25] opacity-0 transition-opacity duration-100 will-change-transform"
      >
        <div className="font-mono text-[11px] font-bold tracking-wider text-red-400 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] whitespace-nowrap">
          {opponentName.toUpperCase()} · {opponentHp}
        </div>
      </div>

      {/* Floating AR Magazine Pickup inside room view (video 00:07–00:11) */}
      {phase === 'playing' && magPickup && (
        <button
          key={magPickup.id}
          type="button"
          onClick={collectMagPickup}
          aria-label="Collect magazine pickup"
          className="absolute z-[35] -translate-x-1/2 -translate-y-1/2 animate-mag-float cursor-pointer select-none touch-none"
          style={{ left: `${magPickup.xPct}%`, top: `${magPickup.yPct}%` }}
        >
          <div className="flex flex-col items-center">
            <div className="w-8 h-14 rounded-sm bg-gradient-to-b from-slate-800 via-slate-700 to-amber-600/90 border border-sky-300/80 shadow-[0_0_18px_rgba(56,189,248,0.65)] flex flex-col justify-between p-1">
              <div className="h-1.5 w-full rounded-[1px] bg-amber-300/90" />
              <div className="space-y-0.5">
                <div className="h-0.5 w-full bg-white/40" />
                <div className="h-0.5 w-full bg-white/40" />
                <div className="h-0.5 w-full bg-white/40" />
              </div>
              <div className="h-2 w-full rounded-[1px] bg-sky-400/90" />
            </div>
            <span className="mt-1 px-1.5 py-0.5 rounded bg-black/65 text-[8px] font-mono font-bold text-sky-200 tracking-wider">
              +MAG
            </span>
          </div>
        </button>
      )}

      {/* Minimal Center Sight Dot + Crisp White X Hitmarker + Stacked Combo Damage (video 00:02–00:04, 00:24, 00:52) */}
      <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
        <div className="relative flex items-center justify-center">
          {isReloading && (
            <svg viewBox="0 0 64 64" className="w-14 h-14 -rotate-90 absolute opacity-80">
              <circle cx="32" cy="32" r="26" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2.5" />
              <circle
                cx="32"
                cy="32"
                r="26"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="2.5"
                strokeDasharray={2 * Math.PI * 26}
                strokeDashoffset={2 * Math.PI * 26 * (1 - reloadProgress)}
                strokeLinecap="round"
              />
            </svg>
          )}

          {hitMarkerKey > 0 && (
            <svg
              key={hitMarkerKey}
              viewBox="0 0 48 48"
              className="w-14 h-14 absolute animate-hitmarker-pop"
            >
              <line x1="8" y1="8" x2="18" y2="18" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" />
              <line x1="40" y1="8" x2="30" y2="18" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" />
              <line x1="8" y1="40" x2="18" y2="30" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" />
              <line x1="40" y1="40" x2="30" y2="30" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" />
            </svg>
          )}

          {/* Tiny clean iron-sight dot (turns bright red on real person lock) */}
          <span
            className={`w-2 h-2 rounded-full transition-colors duration-75 ${
              lockedOnEnemy
                ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.95)]'
                : 'bg-white/55 shadow-[0_0_4px_rgba(0,0,0,0.8)]'
            }`}
          />

          {comboText && (
            <div
              key={comboText.key}
              className="absolute -top-11 whitespace-nowrap text-center animate-banner-enter"
            >
              <div className="font-display font-bold text-2xl sm:text-3xl text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] tabular-nums leading-none">
                {comboText.damage}
              </div>
              {comboText.headshot && (
                <div className="font-mono text-[9px] font-bold text-red-400 tracking-widest mt-0.5 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
                  HEADSHOT
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Exact Video Ultra-Clean White-Outline Landscape HUD */}
      <div className="pointer-events-none absolute inset-0 z-40 safe-area-hud flex flex-col justify-between p-2.5 sm:p-4">
        {/* Top Row: Pause+Timer | YOU vs OPPONENT + Banner | Mute */}
        <div className="flex items-start justify-between gap-2">
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handlePauseToggle}
              aria-label="Pause"
              className="w-8 h-8 rounded-full border border-white/45 bg-black/20 flex items-center justify-center text-white/85 hover:bg-white/15 cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-xs font-semibold text-white/85 tabular-nums drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
              {formatTimer(timeRemaining)}
            </span>
          </div>

          {/* Center Minimal Names + Round Dots + Notification Banner */}
          <div className="flex flex-col items-center flex-1 max-w-md mx-auto">
            <div className="flex items-center gap-2.5 text-[11px] font-mono tracking-wider drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
              <div className="flex flex-col items-start gap-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-white/95 font-bold uppercase truncate max-w-[82px]">
                    {displayName}
                  </span>
                  <span className="tabular-nums text-[10px] text-white/80">{hp}</span>
                  <RoundDots wins={myWins} color={myColor} />
                </div>
                <div className="w-24 h-1 rounded-full bg-white/20 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-100 ${getHpBarClass(hp)}`}
                    style={{ width: `${hpPct}%` }}
                  />
                </div>
              </div>

              <span className="text-white/55 text-[9px] shrink-0">R{roundNumber}</span>

              <div className="flex flex-col items-end gap-0.5">
                <div className="flex items-center gap-1.5">
                  <RoundDots wins={oppWins} color={opponentColor} />
                  <span className="tabular-nums text-[10px] text-red-200">{opponentHp}</span>
                  <span className="text-red-400 font-bold uppercase truncate max-w-[86px] drop-shadow-[0_0_8px_rgba(239,68,68,0.65)]">
                    {opponentName}
                  </span>
                </div>
                <div className="w-24 h-1 rounded-full bg-white/20 overflow-hidden flex justify-end">
                  <div
                    className="h-full bg-red-500 transition-all duration-100"
                    style={{ width: `${Math.max(0, Math.min(100, (opponentHp / GameConfig.MAX_HP) * 100))}%` }}
                  />
                </div>
              </div>
            </div>

            {banner && (
              <div className="mt-1.5 px-3 py-1 rounded-sm bg-black/72 border border-white/18 text-white font-mono text-[10px] font-semibold tracking-widest uppercase whitespace-nowrap animate-banner-enter">
                {banner}
              </div>
            )}

            {settings.debugOverlay && debugHit && (
              <div className="mt-1 px-2 py-0.5 rounded bg-black/72 border border-white/15 font-mono text-[9px] text-slate-200 tracking-wide whitespace-nowrap">
                ZONE:{debugHit.zone.toUpperCase()} · POSE:{Math.round(debugHit.poseConfidence * 100)}% · {debugHit.zone !== 'none' ? 'PERSON LOCK' : 'NO TARGET'}
              </div>
            )}
            {detectorStatus === 'loading' && cameraStatus === 'active' && !banner && (
              <div className="mt-1 font-mono text-[9px] text-white/60 tracking-wider">
                Loading person detection...
              </div>
            )}
            {detectorStatus === 'fallback' && !banner && (
              <div className="mt-1 font-mono text-[9px] text-amber-300/80 tracking-wider">
                Person AI offline — check internet
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={settings.muted ? 'Unmute' : 'Mute'}
            className="pointer-events-auto w-8 h-8 rounded-full border border-white/40 bg-black/20 flex items-center justify-center text-white/80 hover:bg-white/15 cursor-pointer"
          >
            {settings.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Side Edge Bars: Vertical White HP Left | 17 Stacked White Dashes Ammo Right */}
        <div className="flex items-center justify-between my-auto px-0.5">
          {/* Left Vertical HP Bar */}
          <div className="flex flex-col items-center gap-1">
            <span className={`font-mono text-[11px] font-bold tabular-nums drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] ${getHpTextClass(hp)}`}>
              {hp}
            </span>
            <div className="w-1.5 h-28 sm:h-36 rounded-full bg-white/20 overflow-hidden flex items-end shadow-[0_1px_4px_rgba(0,0,0,0.5)]">
              <div
                className={`w-full rounded-full transition-all duration-150 ${getHpBarClass(hp)}`}
                style={{ height: `${hpPct}%` }}
              />
            </div>
          </div>

          {/* Right Vertical 17-Dash Bullet Stack (exact video style!) */}
          <div className="flex flex-col items-center gap-1">
            <div className="flex items-baseline gap-0.5 font-mono text-[11px] font-bold tabular-nums text-white/90 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
              <span>{ammo}</span>
              <span className="text-[9px] text-white/45">/{GameConfig.MAGAZINE_SIZE}</span>
            </div>
            <div className="flex flex-col gap-[3px]">
              {Array.from({ length: GameConfig.MAGAZINE_SIZE }).map((_, i) => {
                // Top-to-bottom depletion matching video
                const bulletIndex = GameConfig.MAGAZINE_SIZE - i;
                const filled = bulletIndex <= ammo;
                const low = ammo <= GameConfig.LOW_AMMO_THRESHOLD;
                return (
                  <span
                    key={i}
                    className={`w-3.5 h-[3px] rounded-[1px] transition-colors duration-75 ${
                      !filled
                        ? 'bg-white/15'
                        : low
                          ? 'bg-amber-300 shadow-[0_0_4px_rgba(252,211,77,0.7)]'
                          : 'bg-white/90'
                    }`}
                  />
                );
              })}
            </div>
            <div className="flex items-center gap-1 mt-1">
              {Array.from({ length: GameConfig.MAX_SPARE_MAGAZINES }).map((_, idx) => (
                <span
                  key={idx}
                  className={`w-1.5 h-2.5 rounded-[1px] ${
                    idx < spareMags ? 'bg-amber-300/90' : 'bg-white/15'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Landscape Thumb Controls (clean white circular outlines matching video) */}
        <div className="flex items-end justify-between gap-4 px-1 pb-0.5">
          <button
            type="button"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setAimState(true);
            }}
            onPointerUp={() => setAimState(false)}
            onPointerCancel={() => setAimState(false)}
            onPointerLeave={() => setAimState(false)}
            className={`pointer-events-auto w-16 h-16 sm:w-[74px] sm:h-[74px] rounded-full border font-display font-bold tracking-[0.14em] text-[11px] flex items-center justify-center transition-all cursor-pointer select-none touch-none ${
              isAiming
                ? 'bg-white/25 border-white text-white scale-95'
                : 'bg-black/15 border-white/65 text-white/90'
            }`}
          >
            AIM
          </button>

          <div className="flex items-end gap-2.5">
            {/* Compact Reload button just like video (auto-reload also remains active!) */}
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                startReload(false);
              }}
              aria-label="Reload"
              className={`pointer-events-auto w-11 h-11 rounded-full border flex items-center justify-center transition-all cursor-pointer select-none touch-none ${
                isReloading
                  ? 'border-white/80 bg-white/20 text-white'
                  : 'border-white/55 bg-black/18 text-white/85 hover:bg-white/12'
              }`}
            >
              <RotateCw className={`w-4 h-4 ${isReloading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                startFireHold();
              }}
              onPointerUp={stopFireHold}
              onPointerCancel={stopFireHold}
              onPointerLeave={stopFireHold}
              className={`pointer-events-auto w-20 h-20 sm:w-[88px] sm:h-[88px] rounded-full border-2 font-display font-bold tracking-[0.16em] text-xs sm:text-sm flex items-center justify-center transition-transform cursor-pointer select-none touch-none ${
                isReloading
                  ? 'bg-black/25 border-white/30 text-white/45'
                  : isFiringHeld
                    ? 'bg-white/28 border-white text-white scale-95'
                    : 'bg-black/18 border-white/75 text-white/95'
              }`}
            >
              {isReloading ? '...' : 'FIRE'}
            </button>
          </div>
        </div>
      </div>

      {/* Round Countdown Overlay */}
      {phase === 'countdown' && countdownVal > 0 && (
        <div className="pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/32">
          <div className="font-mono text-xs tracking-[0.28em] text-white/75 mb-1">
            ROUND {roundNumber} OF {GameConfig.MAX_ROUNDS}
          </div>
          <div
            key={`${roundNumber}_${countdownVal}`}
            className="animate-countdown-pop font-display font-bold text-8xl text-white/95 tabular-nums leading-none"
          >
            {countdownVal}
          </div>
        </div>
      )}

      {/* Round Intermission Overlay */}
      {phase === 'intermission' && (
        <div className="pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/52 px-4 text-center">
          <div className={`font-display font-bold text-4xl sm:text-5xl tracking-[0.14em] ${roundResultColor}`}>
            {roundResultTitle}
          </div>
          <div className="mt-3 flex items-center gap-4 font-mono text-lg sm:text-2xl tabular-nums">
            <span className={myTagClass}>{myColorLabel} {myWins}</span>
            <span className="text-white/45">—</span>
            <span className={oppTagClass}>{oppWins} {oppColorLabel}</span>
          </div>
          <div className="mt-3 font-mono text-xs text-white/70 tracking-wider">
            {matchFinishedFlag
              ? 'Match complete — loading results...'
              : 'Next round starting shortly...'}
          </div>
        </div>
      )}

      {/* Minimal Pause Modal */}
      {phase === 'paused' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-4">
          <div role="dialog" aria-modal="true" aria-label="Paused" className="w-full max-w-xs bg-[#10161F] border border-white/14 rounded-2xl p-5 shadow-2xl space-y-2.5">
            <h2 className="font-display font-bold text-xl text-white text-center mb-3">
              Paused
            </h2>
            <button
              type="button"
              onClick={handlePauseToggle}
              className="w-full py-2.5 rounded-xl bg-[#EA6A24] hover:bg-[#F37B39] text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Resume</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Settings className="w-4 h-4" />
              <span>Settings</span>
            </button>
            <button
              type="button"
              onClick={onExitHome}
              className="w-full py-2.5 rounded-xl bg-transparent hover:bg-white/10 text-slate-300 font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Home className="w-4 h-4" />
              <span>Leave Match</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
