create table if not exists users (
  id uuid primary key,
  email text unique not null,
  display_name text not null,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists wallet_balances (
  user_id uuid primary key references users(id),
  chips bigint not null default 0,
  tokens bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists ledger_entries (
  id uuid primary key,
  user_id uuid not null references users(id),
  currency text not null check (currency in ('chips', 'tokens')),
  entry_type text not null,
  amount bigint not null,
  balance_after bigint not null,
  metadata jsonb,
  created_at timestamptz not null default now()
);

create table if not exists hand_history (
  id uuid primary key,
  table_id text not null,
  hand_id text not null,
  dealer_seat int not null,
  community_cards jsonb not null,
  seat_snapshot jsonb not null,
  pots jsonb not null,
  created_at timestamptz not null default now()
);
