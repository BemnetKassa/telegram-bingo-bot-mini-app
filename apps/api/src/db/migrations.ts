import type { Db } from "./types";

export interface Migration {
  id: string;
  sql: string;
}

const INIT_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  telegram_id BIGINT UNIQUE NOT NULL,
  username TEXT,
  first_name TEXT NOT NULL DEFAULT 'Player',
  last_name TEXT,
  language TEXT NOT NULL DEFAULT 'en',
  role TEXT NOT NULL DEFAULT 'player',
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  referral_code TEXT UNIQUE NOT NULL,
  referred_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wallets (
  user_id UUID PRIMARY KEY REFERENCES users(id),
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id UUID PRIMARY KEY,
  wallet_id UUID NOT NULL REFERENCES wallets(user_id),
  game_id UUID,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ledger_wallet_created_idx ON ledger_entries (wallet_id, created_at DESC);

CREATE TABLE IF NOT EXISTS rooms (
  id UUID PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  buy_in INTEGER NOT NULL CHECK (buy_in > 0),
  card_price INTEGER NOT NULL CHECK (card_price > 0),
  min_players INTEGER NOT NULL DEFAULT 2,
  max_players INTEGER NOT NULL DEFAULT 30,
  max_cards_per_player INTEGER NOT NULL DEFAULT 4,
  call_interval_ms INTEGER NOT NULL DEFAULT 5000,
  intermission_ms INTEGER NOT NULL DEFAULT 30000,
  line_share_bps INTEGER NOT NULL DEFAULT 3000,
  rake_bps INTEGER NOT NULL DEFAULT 0,
  bot_fill INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS games (
  id UUID PRIMARY KEY,
  room_id UUID NOT NULL REFERENCES rooms(id),
  status TEXT NOT NULL,
  seed TEXT,
  seed_hash TEXT NOT NULL,
  called_numbers INTEGER[] NOT NULL DEFAULT '{}',
  pot INTEGER NOT NULL DEFAULT 0,
  rake INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  winner_user_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS games_room_started_idx ON games (room_id, started_at DESC);

CREATE TABLE IF NOT EXISTS game_players (
  game_id UUID NOT NULL REFERENCES games(id),
  player_key TEXT NOT NULL,
  user_id UUID REFERENCES users(id),
  display_name TEXT NOT NULL,
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  card_count INTEGER NOT NULL,
  paid_amount INTEGER NOT NULL DEFAULT 0,
  payout INTEGER NOT NULL DEFAULT 0,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, player_key)
);

CREATE TABLE IF NOT EXISTS cards (
  id UUID PRIMARY KEY,
  game_id UUID NOT NULL REFERENCES games(id),
  player_key TEXT NOT NULL,
  user_id UUID REFERENCES users(id),
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  card_index INTEGER NOT NULL,
  numbers JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (game_id, player_key, card_index)
);

CREATE TABLE IF NOT EXISTS claims (
  id UUID PRIMARY KEY,
  game_id UUID NOT NULL REFERENCES games(id),
  player_key TEXT NOT NULL,
  user_id UUID REFERENCES users(id),
  card_id UUID,
  claim_type TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bonus_claims (
  user_id UUID NOT NULL REFERENCES users(id),
  claim_date TEXT NOT NULL,
  amount INTEGER NOT NULL,
  ledger_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, claim_date)
);

CREATE TABLE IF NOT EXISTS referrals (
  id UUID PRIMARY KEY,
  referrer_id UUID NOT NULL REFERENCES users(id),
  referee_id UUID UNIQUE NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending',
  rewarded_ledger_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id UUID PRIMARY KEY,
  admin_user_id UUID NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  target_user_id UUID,
  payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO rooms (id, code, name, buy_in, card_price, min_players, max_players, max_cards_per_player, call_interval_ms, intermission_ms, line_share_bps, rake_bps, bot_fill, sort_order)
VALUES
  ('00000000-0000-4000-8000-000000000001', 'bronze', 'Bronze', 10, 10, 2, 30, 4, 5000, 30000, 3000, 0, 2, 1),
  ('00000000-0000-4000-8000-000000000002', 'silver', 'Silver', 50, 50, 2, 30, 4, 5000, 30000, 3000, 0, 2, 2),
  ('00000000-0000-4000-8000-000000000003', 'gold',   'Gold',   200, 200, 2, 30, 4, 5000, 40000, 3000, 0, 2, 3)
ON CONFLICT (code) DO NOTHING;
`;

const PAYMENTS_SQL = `
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS registered_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS users_phone_key ON users (phone) WHERE phone IS NOT NULL;

CREATE TABLE IF NOT EXISTS payment_requests (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('deposit', 'withdrawal')),
  method TEXT NOT NULL,
  phone TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID,
  ledger_id UUID
);
CREATE INDEX IF NOT EXISTS payment_requests_status_idx ON payment_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_requests_user_idx ON payment_requests (user_id, created_at DESC);
`;

const BINGO433_SQL = `
CREATE TABLE IF NOT EXISTS bingo_rounds (
  id UUID PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  stake INTEGER NOT NULL CHECK (stake IN (10, 20)),
  round_no INTEGER NOT NULL,
  phase TEXT NOT NULL DEFAULT 'registration' CHECK (phase IN ('registration', 'live', 'finished')),
  registration_ends_at TIMESTAMPTZ NOT NULL,
  live_started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  called_numbers INTEGER[] NOT NULL DEFAULT '{}',
  derash INTEGER NOT NULL DEFAULT 0,
  winner_user_id UUID REFERENCES users(id),
  winner_name TEXT,
  winner_cartela INTEGER,
  winner_pattern TEXT,
  winner_prize INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (stake, round_no)
);
CREATE INDEX IF NOT EXISTS bingo_rounds_stake_phase_idx ON bingo_rounds (stake, phase);

CREATE TABLE IF NOT EXISTS bingo_entries (
  round_id UUID NOT NULL REFERENCES bingo_rounds(id),
  user_id UUID NOT NULL REFERENCES users(id),
  cartela INTEGER NOT NULL CHECK (cartela BETWEEN 1 AND 120),
  stake INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'joined' CHECK (status IN ('joined', 'won', 'lost', 'left')),
  prize INTEGER NOT NULL DEFAULT 0,
  pattern TEXT,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  PRIMARY KEY (round_id, user_id),
  UNIQUE (round_id, cartela)
);
CREATE INDEX IF NOT EXISTS bingo_entries_user_idx ON bingo_entries (user_id, joined_at DESC);
`;

const BINGO433_RULES_SQL = `
-- 600-cartela pool (numbered 1..600).
ALTER TABLE bingo_entries DROP CONSTRAINT IF EXISTS bingo_entries_cartela_check;
ALTER TABLE bingo_entries ADD CONSTRAINT bingo_entries_cartela_check CHECK (cartela BETWEEN 1 AND 600);

-- A player may hold multiple cartelas per round (currently up to three), so
-- the entry identity is (round, player, cartela) instead of (round, player).
ALTER TABLE bingo_entries DROP CONSTRAINT IF EXISTS bingo_entries_pkey;
ALTER TABLE bingo_entries ADD PRIMARY KEY (round_id, user_id, cartela);
`;

const PLAY_AND_MAIN_WALLETS_SQL = `
-- Two-wallet model: existing "balance" becomes the withdrawable Main Wallet
-- (winnings + balances that existed before this migration), while play_balance
-- is the Play Wallet (deposits, welcome bonus, referral bonuses) used first for
-- game entries and never withdrawable.
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS play_balance INTEGER NOT NULL DEFAULT 0 CHECK (play_balance >= 0);

-- Each ledger entry records which wallet bucket it moved. Historical rows were
-- part of the single pre-split balance, which is now the Main Wallet.
ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS wallet_kind TEXT NOT NULL DEFAULT 'main' CHECK (wallet_kind IN ('main', 'play'));
CREATE INDEX IF NOT EXISTS ledger_wallet_kind_created_idx ON ledger_entries (wallet_id, wallet_kind, created_at DESC);
`;

const DEPOSIT_INFO_SQL = `
-- Admin-editable Telebirr deposit details shown by the bot. Singleton row (id = 1);
-- until an admin saves, the API falls back to env/built-in defaults.
CREATE TABLE IF NOT EXISTS deposit_info (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  account_phone TEXT NOT NULL,
  account_name TEXT NOT NULL,
  support_username TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);
`;

const PAYMENT_MESSAGE_SQL = `
-- The Telebirr transfer-confirmation message the player pasted in the bot, kept
-- with the deposit request so admins can verify the transaction before approving.
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS payment_message TEXT;
`;

const HOUSE_FEE_SQL = `
-- App profit on each round: 20% of gross stakes (2 ETB per 10 ETB cartela).
-- derash stores the remaining prize pool actually paid to winners.
ALTER TABLE bingo_rounds ADD COLUMN IF NOT EXISTS rake INTEGER NOT NULL DEFAULT 0;
`;

export const migrations: Migration[] = [
  { id: "001_init", sql: INIT_SQL },
  { id: "002_phone_and_payments", sql: PAYMENTS_SQL },
  { id: "003_bingo433", sql: BINGO433_SQL },
  { id: "004_bingo433_rules", sql: BINGO433_RULES_SQL },
  { id: "005_play_and_main_wallets", sql: PLAY_AND_MAIN_WALLETS_SQL },
  { id: "006_deposit_info", sql: DEPOSIT_INFO_SQL },
  { id: "007_payment_message", sql: PAYMENT_MESSAGE_SQL },
  { id: "008_house_fee", sql: HOUSE_FEE_SQL },
];

export async function migrate(db: Db): Promise<void> {
  await db.query("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
  const applied = new Set((await db.query<{ id: string }>("SELECT id FROM schema_migrations")).rows.map((r) => r.id));
  for (const m of migrations) {
    if (applied.has(m.id)) continue;
    await db.transaction(async (tx) => {
      await tx.exec(m.sql);
      await tx.query("INSERT INTO schema_migrations (id) VALUES ($1)", [m.id]);
    });
  }
}
