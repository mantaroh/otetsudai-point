import type { SeasonalItem, SeasonalMenu, SeasonalStatus } from "../../shared/types";
import { badRequest, notFound } from "../lib/errors";
import { newId } from "../lib/ids";

/**
 * 特別メニュー(期間限定のメニュー)。
 *
 * 大掃除のように、決まった期間だけ出すメニュー。名前は家庭が自由に付ける。
 * 期間中は、子どもの台帳で「いつものお手伝い」より上に出る。
 *
 * いつものメニュー(chores)との違いは、1つ1つに「何まい」が決まっていること。
 * 家族で話し合って決めた枚数なので、貼るときはこの枚数がそのまま貼られる。
 *
 * 期間は家庭のローカル日付('YYYY-MM-DD')で持つ。文字列のまま大小比較できる。
 */

/** 1家庭が持てる(しまっていない)メニューの数。去年のぶんを残しておいても余る程度 */
export const MAX_MENUS = 30;
/** 1つのメニューに入れられる項目の数 */
export const MAX_ITEMS = 50;

/** 今日の日付から見た状態。DB を触らないので単体で確かめられる */
export function statusOf(startsOn: string, endsOn: string, today: string): SeasonalStatus {
  if (today < startsOn) return "upcoming";
  if (today > endsOn) return "ended";
  return "active";
}

interface MenuRow {
  id: string;
  title: string;
  starts_on: string;
  ends_on: string;
}

interface ItemRow {
  id: string;
  menu_id: string;
  name: string;
  emoji: string | null;
  points: number;
}

const MENU_COLUMNS = "id, title, starts_on, ends_on";
const ITEM_COLUMNS = "id, menu_id, name, emoji, points";

function toItem(row: ItemRow): SeasonalItem {
  return { id: row.id, name: row.name, emoji: row.emoji, points: row.points };
}

function toMenu(row: MenuRow, items: ItemRow[], today: string): SeasonalMenu {
  return {
    id: row.id,
    title: row.title,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    status: statusOf(row.starts_on, row.ends_on, today),
    items: items.filter((item) => item.menu_id === row.id).map(toItem),
  };
}

async function listItemRows(db: D1Database, familyId: string): Promise<ItemRow[]> {
  // created_at と id は、sort_order が万一重複したときに順を決めるためだけのもの
  const { results } = await db
    .prepare(
      `SELECT ${ITEM_COLUMNS}
         FROM seasonal_items
        WHERE family_id = ? AND archived_at IS NULL
        ORDER BY sort_order, created_at, id`,
    )
    .bind(familyId)
    .all<ItemRow>();
  return results;
}

/** 状態の並び。いま出ているもの → これから → おわったもの */
const STATUS_RANK: Record<SeasonalStatus, number> = { active: 0, upcoming: 1, ended: 2 };

/**
 * 親設定に出す一覧。しまっていないメニューを全部返す。
 * おわったメニューも残す。来年、期間だけ変えてもう一度使えるように。
 */
export async function listMenus(
  db: D1Database,
  familyId: string,
  today: string,
): Promise<SeasonalMenu[]> {
  const [menus, items] = await Promise.all([
    db
      .prepare(
        `SELECT ${MENU_COLUMNS}
           FROM seasonal_menus
          WHERE family_id = ? AND archived_at IS NULL
          ORDER BY starts_on, created_at, id`,
      )
      .bind(familyId)
      .all<MenuRow>(),
    listItemRows(db, familyId),
  ]);

  return menus.results
    .map((row) => toMenu(row, items, today))
    .sort((a, b) => {
      const rank = STATUS_RANK[a.status] - STATUS_RANK[b.status];
      if (rank !== 0) return rank;
      // おわったものは、最近おわった順。それ以外は、はじまる日が早い順
      return a.status === "ended"
        ? b.endsOn.localeCompare(a.endsOn)
        : a.startsOn.localeCompare(b.startsOn);
    });
}

/**
 * 子どもの台帳に出すぶん。今日が期間に入っていて、項目が1つ以上あるものだけ。
 * 空のメニューは出さない(見出しだけが出ても押すものが無い)。
 */
export async function listActiveMenus(
  db: D1Database,
  familyId: string,
  today: string,
): Promise<SeasonalMenu[]> {
  const menus = await listMenus(db, familyId, today);
  return menus.filter((menu) => menu.status === "active" && menu.items.length > 0);
}

export async function getMenu(
  db: D1Database,
  familyId: string,
  menuId: string,
  today: string,
): Promise<SeasonalMenu | null> {
  const row = await db
    .prepare(
      `SELECT ${MENU_COLUMNS} FROM seasonal_menus
        WHERE family_id = ? AND id = ? AND archived_at IS NULL`,
    )
    .bind(familyId, menuId)
    .first<MenuRow>();
  if (!row) return null;

  const { results } = await db
    .prepare(
      `SELECT ${ITEM_COLUMNS}
         FROM seasonal_items
        WHERE family_id = ? AND menu_id = ? AND archived_at IS NULL
        ORDER BY sort_order, created_at, id`,
    )
    .bind(familyId, menuId)
    .all<ItemRow>();
  return toMenu(row, results, today);
}

export interface MenuInput {
  title: string;
  startsOn: string;
  endsOn: string;
}

function assertPeriod(startsOn: string, endsOn: string): void {
  if (startsOn > endsOn) throw badRequest("おわりの日は、はじまりの日より後にしてください");
}

export async function createMenu(
  db: D1Database,
  familyId: string,
  input: MenuInput,
  today: string,
): Promise<SeasonalMenu> {
  assertPeriod(input.startsOn, input.endsOn);

  const count = await db
    .prepare("SELECT COUNT(*) AS n FROM seasonal_menus WHERE family_id = ? AND archived_at IS NULL")
    .bind(familyId)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_MENUS) {
    throw badRequest("特別メニューが多すぎます。使わないものをしまってください");
  }

  const id = newId("ssn");
  await db
    .prepare(
      `INSERT INTO seasonal_menus (id, family_id, title, starts_on, ends_on, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, familyId, input.title, input.startsOn, input.endsOn, Date.now())
    .run();

  return {
    id,
    title: input.title,
    startsOn: input.startsOn,
    endsOn: input.endsOn,
    status: statusOf(input.startsOn, input.endsOn, today),
    items: [],
  };
}

export interface MenuPatch {
  title?: string;
  startsOn?: string;
  endsOn?: string;
  archived?: boolean;
}

/**
 * 名前・期間を変える。しまう(archived)と一覧からも台帳からも消える。
 * しまったメニューから貼った記録は、名前ごと grants に残っているので消えない。
 */
export async function updateMenu(
  db: D1Database,
  familyId: string,
  menuId: string,
  patch: MenuPatch,
  today: string,
): Promise<SeasonalMenu | null> {
  const current = await getMenu(db, familyId, menuId, today);
  if (!current) return null;

  // 片方の日付だけ送られてきても、もう片方と合わせて前後を確かめる
  const startsOn = patch.startsOn ?? current.startsOn;
  const endsOn = patch.endsOn ?? current.endsOn;
  assertPeriod(startsOn, endsOn);

  await db
    .prepare(
      `UPDATE seasonal_menus
          SET title = ?, starts_on = ?, ends_on = ?, archived_at = ?
        WHERE family_id = ? AND id = ?`,
    )
    .bind(
      patch.title ?? current.title,
      startsOn,
      endsOn,
      patch.archived ? Date.now() : null,
      familyId,
      menuId,
    )
    .run();

  // しまったあとは getMenu で引けないので、しまう直前の姿を返す
  if (patch.archived) return current;
  return getMenu(db, familyId, menuId, today);
}

export interface ItemInput {
  name: string;
  emoji: string | null;
  points: number;
}

/** 項目を足す。足した順に下へ並ぶ(話し合いながら書き出していく順のまま) */
export async function addItem(
  db: D1Database,
  familyId: string,
  menuId: string,
  input: ItemInput,
  today: string,
): Promise<SeasonalMenu | null> {
  const menu = await getMenu(db, familyId, menuId, today);
  if (!menu) return null;
  if (menu.items.length >= MAX_ITEMS) throw badRequest("このメニューには、これ以上足せません");

  await db
    .prepare(
      `INSERT INTO seasonal_items (id, family_id, menu_id, name, emoji, points, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?,
               (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seasonal_items WHERE family_id = ? AND menu_id = ?),
               ?)`,
    )
    .bind(
      newId("sit"),
      familyId,
      menuId,
      input.name,
      input.emoji,
      input.points,
      familyId,
      menuId,
      Date.now(),
    )
    .run();

  return getMenu(db, familyId, menuId, today);
}

export interface ItemPatch {
  name?: string;
  emoji?: string | null;
  points?: number;
  archived?: boolean;
}

/** 項目を変える。返すのは、その項目が入っているメニュー全体 */
export async function updateItem(
  db: D1Database,
  familyId: string,
  itemId: string,
  patch: ItemPatch,
  today: string,
): Promise<SeasonalMenu | null> {
  const row = await db
    .prepare(
      `SELECT menu_id FROM seasonal_items
        WHERE family_id = ? AND id = ? AND archived_at IS NULL`,
    )
    .bind(familyId, itemId)
    .first<{ menu_id: string }>();
  if (!row) return null;

  const assignments: string[] = [];
  const values: Array<string | number | null> = [];
  if (patch.name !== undefined) {
    assignments.push("name = ?");
    values.push(patch.name);
  }
  if (patch.emoji !== undefined) {
    assignments.push("emoji = ?");
    values.push(patch.emoji);
  }
  if (patch.points !== undefined) {
    assignments.push("points = ?");
    values.push(patch.points);
  }
  if (patch.archived) {
    assignments.push("archived_at = ?");
    values.push(Date.now());
  }

  if (assignments.length > 0) {
    await db
      .prepare(`UPDATE seasonal_items SET ${assignments.join(", ")} WHERE family_id = ? AND id = ?`)
      .bind(...values, familyId, itemId)
      .run();
  }
  return getMenu(db, familyId, row.menu_id, today);
}

/**
 * シールを貼るときに、項目を引き当てる。
 *
 * 今日が期間に入っていなければ断る。台帳を開いたまま日付が変わった端末が、
 * きのうまでのメニューを押してくることがあるため、画面ではなくここで止める。
 * 「存在しない」「他の家庭のもの」「しまってある」は区別しない。
 */
export async function getGrantableItem(
  db: D1Database,
  familyId: string,
  itemId: string,
  today: string,
): Promise<SeasonalItem> {
  const row = await db
    .prepare(
      `SELECT i.id, i.menu_id, i.name, i.emoji, i.points, m.starts_on, m.ends_on
         FROM seasonal_items i
         JOIN seasonal_menus m ON m.id = i.menu_id AND m.family_id = i.family_id
        WHERE i.family_id = ? AND i.id = ?
          AND i.archived_at IS NULL AND m.archived_at IS NULL`,
    )
    .bind(familyId, itemId)
    .first<ItemRow & { starts_on: string; ends_on: string }>();
  if (!row) throw notFound("そのメニューは見つかりませんでした");

  const status = statusOf(row.starts_on, row.ends_on, today);
  if (status === "upcoming") throw badRequest("このメニューは、まだ はじまっていません");
  if (status === "ended") throw badRequest("このメニューは、もう おわりました");
  return toItem(row);
}
