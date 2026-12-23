export type AppScreen = 'splash' | 'home' | 'lobby' | 'battle' | 'result';

export type BattlePhase = 'countdown' | 'playing' | 'intermission' | 'paused';

export type TeamColor = 'red' | 'blue';

export type BlasterAnimState = 'idle' | 'draw' | 'fire' | 'reload' | 'empty';

export type CameraStatus = 'idle' | 'requesting' | 'active' | 'fallback';

export type BannerKind =
  | 'KEEP THE PLAYER IN VIEW'
  | 'TARGET IDENTITY UNCLEAR - CHANGE ANGLE'
  | 'NO AMMO'
  | 'SCAN THE FLOOR FOR AMMO'
  | '+1 MAGAZINE';

export interface GameSettings {
  volume: number; // 0..1
  vibration: boolean;
  aimSensitivity: number; // 0.5..2.0
  preferCamera: boolean;
  muted: boolean;
  debugOverlay: boolean;
}

export interface MatchResultSummary {
  outcome: 'win' | 'lose' | 'draw';
  playerName: string;
  opponentName: string;
  myColor: TeamColor;
  opponentColor: TeamColor;
  myRoundWins: number;
  opponentRoundWins: number;
  shotsFired: number;
  hits: number;
  headshots: number;
  damageDealt: number;
  roomCode: string;
}

export const DEFAULT_SETTINGS: GameSettings = {
  volume: 0.8,
  vibration: true,
  aimSensitivity: 1.0,
  preferCamera: true,
  muted: false,
  debugOverlay: false,
};
