/**
 * Central balance, timing, and app branding constants.
 * Mirrors the single-file GameConfig.java architecture so tuning is instant.
 */
export const GameConfig = {
  APP_TITLE: 'Room Raiders AR',
  FALLBACK_ROOM_IMAGE: '/src/assets/images/indoor_room_backdrop_1798024979610.jpg',

  // Health & Damage
  MAX_HP: 500,
  DAMAGE_HEAD: 50,
  DAMAGE_TORSO: 25,
  DAMAGE_LIMB: 15,
  HP_WARN_THRESHOLD: 250,
  HP_CRIT_THRESHOLD: 125,

  // Regeneration
  REGEN_PER_SECOND: 12,
  REGEN_CAP: 400,
  REGEN_DELAY_SECONDS: 3,

  // Weapon & Ammo
  MAGAZINE_SIZE: 17,
  STARTING_SPARE_MAGAZINES: 2,
  MAX_SPARE_MAGAZINES: 3,
  MIN_MS_BETWEEN_SHOTS: 130,
  RELOAD_MS: 1500,
  AUTO_RELOAD: true,
  LOW_AMMO_THRESHOLD: 5,

  // Match Timing (1v1 Best of 3 Rounds)
  MATCH_TIME_SECONDS: 180,
  COUNTDOWN_SECONDS: 3,
  ROUND_INTERMISSION_SECONDS: 3,
  MAX_ROUNDS: 3,
  ROUNDS_TO_WIN: 2,
  COMBO_RESET_MS: 1800,

  // Camera & Aiming
  ANALYSIS_WIDTH: 640,
  ANALYSIS_HEIGHT: 480,
  AIM_ZOOM_SCALE: 1.28,
  AIM_FOV_BASE: 46,
  AIM_FOV_ZOOMED: 38,

  // Banner Messages (exact video strings)
  BANNERS: {
    KEEP_IN_VIEW: 'KEEP THE PLAYER IN VIEW',
    TARGET_UNCLEAR: 'TARGET IDENTITY UNCLEAR - CHANGE ANGLE',
    NO_AMMO: 'NO AMMO',
    SCAN_FLOOR: 'SCAN THE FLOOR FOR AMMO',
    PICKUP_MAG: '+1 MAGAZINE',
  },

  // Storage Keys
  STORAGE_SAFETY_ACCEPTED: 'rr_ar_safety_accepted_v1',
  STORAGE_SETTINGS: 'rr_ar_settings_v1',
  STORAGE_PLAYER_NAME: 'rr_ar_player_name_v1',
} as const;
