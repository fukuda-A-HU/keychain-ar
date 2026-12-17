-- プリントキーホルダー：はじめの表。キーホルダーはタグの UID（または デモ用の ID）ごとに 1 行

-- 持ち主のアカウント（メール＋パスワード。ログインのたびにメールのコードも確かめる）
CREATE TABLE accounts (
  account_id     TEXT PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE,        -- 小文字にそろえる
  pw_hash        TEXT NOT NULL,               -- pbkdf2$<回数>$<salt>$<hash>
  verified_at    INTEGER NOT NULL DEFAULT 0,  -- メールのコードを確かめた時刻（0 はまだ）
  vroid_user_id  TEXT NOT NULL DEFAULT '',
  vroid_name     TEXT NOT NULL DEFAULT '',
  access_token   TEXT NOT NULL DEFAULT '',
  refresh_token  TEXT NOT NULL DEFAULT '',
  token_exp      INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

-- ログイン。sid そのものではなく SHA-256 を保存する（クッキーにだけ本物がある）
CREATE TABLE sessions (
  sid_hash   TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX sessions_account ON sessions(account_id);

-- メールで送る 6 桁のコード（新規登録・ログイン・パスワードの再設定）
CREATE TABLE email_codes (
  ticket_hash TEXT PRIMARY KEY,
  purpose     TEXT NOT NULL,           -- signup / login / reset
  account_id  TEXT NOT NULL DEFAULT '',
  email       TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX email_codes_email ON email_codes(email, created_at);

-- キーホルダー（タグ 1 個 = 1 行）。番号と登録コードを先に発行し、最初のタップで登録する
--   kind: ''（未登録）/ url（URL だけ）/ profile（プロフィール・AR）
-- 画像は R2 の kc/<keychain_id>/thumb（プロフィール画像）・front・back（ARの目印）
CREATE TABLE keychains (
  keychain_id     TEXT PRIMARY KEY,       -- タグの UID（16 進 14 桁・小文字）。デモ用は英小文字と数字 10 文字
  number          INTEGER NOT NULL UNIQUE,-- 管理用の通し番号（K-0001 のように見せる）
  is_demo         INTEGER NOT NULL DEFAULT 0,
  kind            TEXT NOT NULL DEFAULT '',
  account_id      TEXT,
  link_url        TEXT NOT NULL DEFAULT '', -- kind=url のときに開く URL
  name            TEXT NOT NULL DEFAULT '',
  comment         TEXT NOT NULL DEFAULT '',
  links           TEXT NOT NULL DEFAULT '[]', -- [{ "label": "X", "url": "https://..." }]
  has_thumb       INTEGER NOT NULL DEFAULT 0,
  has_front       INTEGER NOT NULL DEFAULT 0,
  has_back        INTEGER NOT NULL DEFAULT 0,
  marker_ver      INTEGER NOT NULL DEFAULT 0, -- 目印を撮り直すたびに増やす（端末のキャッシュ用）
  character_id    TEXT NOT NULL DEFAULT '',
  character_name  TEXT NOT NULL DEFAULT '',
  character_thumb TEXT NOT NULL DEFAULT '',
  license         TEXT NOT NULL DEFAULT '',
  ar_until        INTEGER NOT NULL DEFAULT 0, -- この時刻まで、タッチした人に AR を見せる
  taps            INTEGER NOT NULL DEFAULT 0,
  last_tap_at     INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  registered_at   INTEGER NOT NULL DEFAULT 0,
  updated_at      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX keychains_account ON keychains(account_id);

-- 未登録のキーホルダーの登録をはじめた人への一時的な許可（30 分）
CREATE TABLE claims (
  token_hash  TEXT PRIMARY KEY,
  keychain_id TEXT NOT NULL,
  expires_at  INTEGER NOT NULL
);

-- VRoid Hub 連携の途中（10 分）
CREATE TABLE oauth_states (
  state      TEXT PRIMARY KEY,
  verifier   TEXT NOT NULL,
  account_id TEXT NOT NULL,
  back       TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL
);

-- 小さな設定（Gmail の送信元など）
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
