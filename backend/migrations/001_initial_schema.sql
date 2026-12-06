CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text,
  full_name text NOT NULL DEFAULT '',
  email_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique_idx ON users (lower(email));

CREATE TABLE IF NOT EXISTS auth_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google', 'apple')),
  provider_subject text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_subject)
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions (user_id, expires_at);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name text NOT NULL DEFAULT '',
  avatar_url text,
  currency text NOT NULL DEFAULT 'KES' CHECK (currency ~ '^[A-Z]{3}$'),
  date_format text NOT NULL DEFAULT 'MMM d, yyyy'
    CHECK (date_format IN ('MMM d, yyyy', 'dd/MM/yyyy', 'MM/dd/yyyy')),
  theme text NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark', 'system')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  type text NOT NULL CHECK (type IN ('income', 'expense')),
  color text NOT NULL DEFAULT '#8b5cf6',
  icon text NOT NULL DEFAULT 'wallet',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, type, name)
);

CREATE TABLE IF NOT EXISTS financial_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  account_type text NOT NULL CHECK (account_type IN ('cash', 'mpesa', 'bank', 'savings', 'other')),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency ~ '^[A-Z]{3}$'),
  opening_balance numeric(14, 2) NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

CREATE TABLE IF NOT EXISTS transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  description text NOT NULL DEFAULT '',
  merchant text NOT NULL DEFAULT '',
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  original_amount numeric(14, 2),
  original_currency text NOT NULL DEFAULT 'KES' CHECK (original_currency ~ '^[A-Z]{3}$'),
  converted_amount numeric(14, 2),
  reporting_currency text NOT NULL DEFAULT 'KES' CHECK (reporting_currency ~ '^[A-Z]{3}$'),
  conversion_rate numeric(18, 8),
  conversion_date date,
  type text NOT NULL CHECK (type IN ('income', 'expense', 'transfer')),
  category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 80),
  date date NOT NULL,
  posted_date date,
  transaction_status text NOT NULL DEFAULT 'posted',
  provider text,
  provider_reference text,
  source text NOT NULL DEFAULT 'manual',
  reconciliation_status text NOT NULL DEFAULT 'manual',
  account text NOT NULL CHECK (char_length(account) BETWEEN 1 AND 80),
  account_id uuid REFERENCES financial_accounts(id) ON DELETE SET NULL,
  transfer_account text,
  transfer_account_id uuid REFERENCES financial_accounts(id) ON DELETE SET NULL,
  payment_method text NOT NULL CHECK (payment_method IN ('M-Pesa', 'Cash', 'Bank', 'Debit card', 'Credit card', 'Other')),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  receipt_name text,
  receipt_type text,
  receipt_data bytea,
  external_transaction_id text,
  imported_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (type = 'transfer' OR (transfer_account_id IS NULL AND transfer_account IS NULL)),
  CHECK (
    (receipt_name IS NULL AND receipt_type IS NULL AND receipt_data IS NULL) OR
    (receipt_name IS NOT NULL AND receipt_type IS NOT NULL AND receipt_data IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS transactions_user_date_idx ON transactions (user_id, date DESC, id DESC);
CREATE INDEX IF NOT EXISTS transactions_user_type_date_idx ON transactions (user_id, type, date DESC, id DESC);
CREATE INDEX IF NOT EXISTS transactions_user_account_date_idx ON transactions (user_id, account_id, date DESC, id DESC);
CREATE INDEX IF NOT EXISTS transactions_user_transfer_account_date_idx ON transactions (user_id, transfer_account_id, date DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS transactions_external_id_idx
  ON transactions (user_id, provider, external_transaction_id)
  WHERE provider IS NOT NULL AND external_transaction_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id uuid REFERENCES categories(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  period_month date NOT NULL CHECK (period_month = date_trunc('month', period_month)::date),
  warning_percentage smallint NOT NULL DEFAULT 85 CHECK (warning_percentage BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, category_id, period_month)
);
CREATE INDEX IF NOT EXISTS budgets_user_period_idx ON budgets (user_id, period_month DESC, id DESC);

CREATE TABLE IF NOT EXISTS savings_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 40),
  target_amount numeric(14, 2) NOT NULL CHECK (target_amount > 0),
  saved_amount numeric(14, 2) NOT NULL DEFAULT 0 CHECK (saved_amount >= 0),
  deadline date,
  icon text NOT NULL DEFAULT 'target',
  color text NOT NULL DEFAULT 'lavender',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS savings_goals_user_created_idx ON savings_goals (user_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS savings_goal_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal_id uuid NOT NULL REFERENCES savings_goals(id) ON DELETE CASCADE,
  movement text NOT NULL CHECK (movement IN ('contribution', 'withdrawal')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS savings_contributions_goal_idx
  ON savings_goal_contributions (user_id, goal_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS money_journal_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  entry_date date NOT NULL DEFAULT current_date,
  reflection text NOT NULL DEFAULT '' CHECK (char_length(reflection) <= 12000),
  financial_win text NOT NULL DEFAULT '' CHECK (char_length(financial_win) <= 2000),
  lesson text NOT NULL DEFAULT '' CHECK (char_length(lesson) <= 2000),
  tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 10),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (char_length(btrim(reflection)) + char_length(btrim(financial_win)) + char_length(btrim(lesson)) > 0)
);
CREATE INDEX IF NOT EXISTS money_journal_user_date_idx
  ON money_journal_entries (user_id, entry_date DESC, id DESC);

CREATE TABLE IF NOT EXISTS financial_calendar_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  event_type text NOT NULL CHECK (event_type IN ('bill', 'rent', 'payday', 'subscription', 'loan_payment', 'savings_contribution', 'recurring_expense', 'reminder')),
  event_date date NOT NULL,
  amount numeric(14, 2) CHECK (amount IS NULL OR amount >= 0),
  recurrence text NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  repeat_until date,
  remind_before_days smallint CHECK (remind_before_days IS NULL OR remind_before_days IN (0, 1, 3, 7)),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  completed_dates date[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((repeat_until IS NULL OR repeat_until >= event_date) AND (recurrence <> 'none' OR repeat_until IS NULL))
);
CREATE INDEX IF NOT EXISTS financial_calendar_user_date_idx
  ON financial_calendar_events (user_id, event_date, id);

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('budget_warning', 'budget_exceeded', 'upcoming_bill', 'savings_milestone', 'financial_reminder', 'monthly_summary')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 1000),
  icon text NOT NULL DEFAULT 'reminder',
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON notifications (user_id, created_at DESC, id DESC);
