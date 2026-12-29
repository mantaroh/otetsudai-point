-- 特別メニュー(期間限定のメニュー)。
--
-- 大掃除や夏休みのように、決まった期間だけ出すメニュー。名前は家庭が自由に付ける。
-- 期間中は、子どもの台帳で「いつものお手伝い」より上に出る。
--
-- chores には混ぜず、別のテーブルにしてある。
--   * いつものメニューと違い、1つ1つに「何まい」が決まっている(家族で話し合って決める)。
--     chores の default_count は「めやす」で、貼る枚数は子が押した回数で決まる。意味が違う。
--   * chores は (family_id, name_norm) がユニークなので、いつものメニューにある
--     「まどふき」を、特別メニューに別の枚数で入れられなくなる。
--   * 並べ替え(PUT /chores/order)は「アーカイブされていない chores 全部」を前提にしている。
--
-- 期間は絶対時刻ではなく、家庭のローカル日付で持つ(2倍デーと同じ)。
-- 日付が過ぎれば自然に出なくなるので、期限切れを掃除する仕組みが要らない。

CREATE TABLE seasonal_menus (
  id          TEXT PRIMARY KEY,
  family_id   TEXT NOT NULL REFERENCES families (id),
  title       TEXT NOT NULL,          -- 自由入力。「ねんまつ ピカピカ大作戦」
  starts_on   TEXT NOT NULL,          -- 'YYYY-MM-DD'(家庭のローカル日付)。この日から出る
  ends_on     TEXT NOT NULL,          -- 'YYYY-MM-DD'。この日まで出る(当日を含む)
  created_at  INTEGER NOT NULL,
  archived_at INTEGER,
  CHECK (starts_on <= ends_on)
);
CREATE INDEX seasonal_menus_family ON seasonal_menus (family_id, archived_at, ends_on);

CREATE TABLE seasonal_items (
  id          TEXT PRIMARY KEY,
  family_id   TEXT NOT NULL REFERENCES families (id),
  menu_id     TEXT NOT NULL REFERENCES seasonal_menus (id),
  name        TEXT NOT NULL,
  emoji       TEXT,
  -- 1回やると貼られるシールの枚数。めやすではなく、この枚数がそのまま貼られる
  points      INTEGER NOT NULL DEFAULT 1 CHECK (points BETWEEN 1 AND 50),
  sort_order  INTEGER NOT NULL DEFAULT 0,   -- 足した順。小さいほど上
  created_at  INTEGER NOT NULL,
  archived_at INTEGER
);
CREATE INDEX seasonal_items_menu ON seasonal_items (family_id, menu_id, archived_at, sort_order);

-- どのメニューから貼られたか。名前と絵文字は今まで通り chore_label / chore_emoji に凍結する。
-- 特別メニューから貼った記録は chore_id が NULL で、こちらが入る。
ALTER TABLE grants ADD COLUMN seasonal_item_id TEXT REFERENCES seasonal_items (id);
