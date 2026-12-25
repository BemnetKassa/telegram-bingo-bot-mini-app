import { z } from "zod";

const optionalPositiveInt = z.preprocess(
  (v) => (v === "" || v === undefined || v === null ? undefined : v),
  z.coerce.number().int().positive().optional(),
);

const optionalString = z.preprocess(
  (v) => (v === "" || v === undefined || v === null ? undefined : v),
  z.string().optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: optionalString,
  /** Direct (non-pooled) Neon connection string, used for schema migrations. */
  DATABASE_URL_UNPOOLED: optionalString,
  PGLITE_DATA_DIR: optionalString,
  JWT_SECRET: z.string().min(8).default("dev-secret-change-me"),
  JWT_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24 * 7),
  TELEGRAM_INITDATA_MAX_AGE_SECONDS: z.coerce.number().int().positive().default(86400),
  ADMIN_TELEGRAM_IDS: z.string().default(""),
  // Fallback values for the admin-editable deposit info until an admin saves it.
  TELEBIRR_NUMBER: optionalString,
  DEPOSIT_ACCOUNT_NAME: optionalString,
  ADMIN_USERNAME: optionalString,
  STARTING_GRANT: z.coerce.number().int().nonnegative().default(10),
  REFERRAL_BONUS: z.coerce.number().int().nonnegative().default(100),
  MIN_GAMES_FOR_WITHDRAW: z.coerce.number().int().nonnegative().default(10),
  CORS_ORIGIN: z.string().default("*"),
  BOT_TOKEN: optionalString,
  BOT_USERNAME: optionalString,
  CALL_INTERVAL_MS: optionalPositiveInt,
  INTERMISSION_MS: optionalPositiveInt,
  BINGO_REGISTRATION_MS: optionalPositiveInt,
  BINGO_CALL_MIN_MS: optionalPositiveInt,
  BINGO_CALL_MAX_MS: optionalPositiveInt,
  BINGO_FINISHED_MS: optionalPositiveInt,
  BINGO_BOT_CLAIM_MS: optionalPositiveInt,
  BINGO_BOT_MIN: optionalPositiveInt,
  BINGO_BOT_MAX: optionalPositiveInt,
  DEV_LOGIN: z.enum(["true", "false"]).optional(),
});

export interface AppConfig {
  env: "development" | "test" | "production";
  port: number;
  databaseUrl?: string;
  databaseUrlUnpooled?: string;
  pgliteDataDir?: string;
  jwtSecret: string;
  jwtTtlSeconds: number;
  initDataMaxAgeSeconds: number;
  adminIds: number[];
  telebirrNumber?: string;
  depositAccountName?: string;
  adminUsername?: string;
  startingGrant: number;
  referralBonus: number;
  minGamesForWithdraw: number;
  corsOrigin: string;
  botToken?: string;
  botUsername?: string;
  callIntervalMs?: number;
  intermissionMs?: number;
  /** JAH BINGO table timing: how long the cartela registration window stays open. */
  bingoRegistrationMs: number;
  bingoCallMinMs?: number;
  bingoCallMaxMs?: number;
  /** Pause after a round finishes before the next registration window opens. */
  bingoFinishedMs?: number;
  bingoBotClaimMs?: number;
  bingoBotMin: number;
  bingoBotMax: number;
  allowDevLogin: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const e = parsed.data;
  if (e.NODE_ENV === "production" && e.JWT_SECRET === "dev-secret-change-me") {
    throw new Error("JWT_SECRET must be set to a strong secret in production");
  }
  return {
    env: e.NODE_ENV,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    databaseUrlUnpooled: e.DATABASE_URL_UNPOOLED,
    pgliteDataDir: e.PGLITE_DATA_DIR,
    jwtSecret: e.JWT_SECRET,
    jwtTtlSeconds: e.JWT_TTL_SECONDS,
    initDataMaxAgeSeconds: e.TELEGRAM_INITDATA_MAX_AGE_SECONDS,
    adminIds: e.ADMIN_TELEGRAM_IDS.split(",").map((s) => s.trim()).filter(Boolean).map(Number).filter((n) => Number.isFinite(n)),
    telebirrNumber: e.TELEBIRR_NUMBER?.trim() || undefined,
    depositAccountName: e.DEPOSIT_ACCOUNT_NAME?.trim() || undefined,
    adminUsername: e.ADMIN_USERNAME?.trim().replace(/^@+/, "") || undefined,
    startingGrant: e.STARTING_GRANT,
    referralBonus: e.REFERRAL_BONUS,
    minGamesForWithdraw: e.MIN_GAMES_FOR_WITHDRAW,
    corsOrigin: e.CORS_ORIGIN,
    botToken: e.BOT_TOKEN,
    botUsername: e.BOT_USERNAME,
    callIntervalMs: e.CALL_INTERVAL_MS,
    intermissionMs: e.INTERMISSION_MS,
    bingoRegistrationMs: e.BINGO_REGISTRATION_MS ?? 45_000,
    bingoCallMinMs: e.BINGO_CALL_MIN_MS,
    bingoCallMaxMs: e.BINGO_CALL_MAX_MS,
    bingoFinishedMs: e.BINGO_FINISHED_MS,
    bingoBotClaimMs: e.BINGO_BOT_CLAIM_MS,
    // Real players only by default: no bot/mock seats are filled at live tables.
    bingoBotMin: e.BINGO_BOT_MIN ?? 0,
    bingoBotMax: Math.max(e.BINGO_BOT_MIN ?? 0, e.BINGO_BOT_MAX ?? 0),
    allowDevLogin: e.DEV_LOGIN ? e.DEV_LOGIN === "true" : e.NODE_ENV !== "production",
  };
}
