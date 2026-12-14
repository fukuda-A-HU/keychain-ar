-- keychain-ar の保存先（Cloudflare D1）。時刻はすべて UNIX ミリ秒

-- VRoid Hub でログインした持ち主。トークンはここにだけ置き、ブラウザには出さない
CREATE TABLE users (
  user_id         TEXT PRIMARY KEY,
  vroid_user_id   TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL DEFAULT '',
  icon_url        TEXT NOT NULL DEFAULT '',
  character_id    TEXT NOT NULL DEFAULT '',
  character_name  TEXT NOT NULL DEFAULT '',
  character_thumb TEXT NOT NULL DEFAULT '',
  license         TEXT NOT NULL DEFAULT '',
  access_token    TEXT NOT NULL DEFAULT '',
  refresh_token   TEXT NOT NULL DEFAULT '',
  token_exp       INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

-- ログイン。sid そのものではなく SHA-256 を保存する（クッキーにだけ本物がある）
CREATE TABLE sessions (
  sid_hash   TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- キーホルダー。画像は R2 の kc/<keychain_id>/front と back
CREATE TABLE keychains (
  keychain_id TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  receipt_no  TEXT NOT NULL DEFAULT '',
  has_back    INTEGER NOT NULL DEFAULT 0,
  link_url    TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX keychains_user ON keychains(user_id);

-- 「見たい」。status: pending / approved / denied / revoked
CREATE TABLE requests (
  request_id  TEXT PRIMARY KEY,
  owner_id    TEXT NOT NULL,
  viewer_id   TEXT NOT NULL,
  status      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  answered_at INTEGER NOT NULL DEFAULT 0,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX requests_owner ON requests(owner_id, viewer_id);

-- VRoid Hub ログインの途中（10 分）
CREATE TABLE oauth_states (
  state      TEXT PRIMARY KEY,
  verifier   TEXT NOT NULL,
  back       TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL
);

-- 受付フォームのキャラ選び（使うたびに延びる）
CREATE TABLE pick_tokens (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
