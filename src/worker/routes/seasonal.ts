import { Hono } from "hono";
import { notFound } from "../lib/errors";
import { dayKey } from "../lib/day";
import {
  asDate,
  asInt,
  asOptionalBool,
  asOptionalString,
  asString,
  readJson,
} from "../lib/validate";
import { getTimeZone } from "../db/family";
import { addItem, createMenu, listMenus, updateItem, updateMenu } from "../db/seasonal";
import { getAuth, requireParent } from "../auth/middleware";
import type { AppBindings, AppContext } from "../types";

/**
 * 特別メニュー(期間限定のメニュー)。決められるのは親だけ。
 *
 * いま出ているメニューは bootstrap から返すので、ここは親向けの設定 API に絞る。
 * 変更系は、変えたあとのメニューを項目ごと返す。画面はそれをそのまま描き直せばよい。
 */
export const seasonalRoutes = new Hono<AppBindings>();

async function today(c: AppContext): Promise<string> {
  const auth = getAuth(c);
  return dayKey(Date.now(), await getTimeZone(c.env.DB, auth.familyId));
}

seasonalRoutes.get("/seasonal-menus", requireParent, async (c) => {
  const auth = getAuth(c);
  const key = await today(c);
  return c.json({ today: key, menus: await listMenus(c.env.DB, auth.familyId, key) });
});

seasonalRoutes.post("/seasonal-menus", requireParent, async (c) => {
  const auth = getAuth(c);
  const body = await readJson<{ title?: unknown; startsOn?: unknown; endsOn?: unknown }>(c.req.raw);
  const menu = await createMenu(
    c.env.DB,
    auth.familyId,
    {
      title: asString(body.title, "メニューの名前", { max: 30 }),
      startsOn: asDate(body.startsOn, "はじまりの日"),
      endsOn: asDate(body.endsOn, "おわりの日"),
    },
    await today(c),
  );
  return c.json(menu, 201);
});

seasonalRoutes.patch("/seasonal-menus/:menuId", requireParent, async (c) => {
  const auth = getAuth(c);
  const body = await readJson<{
    title?: unknown;
    startsOn?: unknown;
    endsOn?: unknown;
    archived?: unknown;
  }>(c.req.raw);

  const menu = await updateMenu(
    c.env.DB,
    auth.familyId,
    c.req.param("menuId"),
    {
      ...(body.title !== undefined ? { title: asString(body.title, "メニューの名前", { max: 30 }) } : {}),
      ...(body.startsOn !== undefined ? { startsOn: asDate(body.startsOn, "はじまりの日") } : {}),
      ...(body.endsOn !== undefined ? { endsOn: asDate(body.endsOn, "おわりの日") } : {}),
      ...(body.archived !== undefined
        ? { archived: asOptionalBool(body.archived, "archived") ?? false }
        : {}),
    },
    await today(c),
  );
  if (!menu) throw notFound();
  return c.json(menu);
});

seasonalRoutes.post("/seasonal-menus/:menuId/items", requireParent, async (c) => {
  const auth = getAuth(c);
  const body = await readJson<{ name?: unknown; emoji?: unknown; points?: unknown }>(c.req.raw);
  const menu = await addItem(
    c.env.DB,
    auth.familyId,
    c.req.param("menuId"),
    {
      name: asString(body.name, "お手伝いの名前", { max: 40 }),
      emoji: asOptionalString(body.emoji, "絵文字", { max: 8 }),
      points: body.points === undefined ? 1 : asInt(body.points, "枚数", { min: 1, max: 50 }),
    },
    await today(c),
  );
  if (!menu) throw notFound();
  return c.json(menu, 201);
});

seasonalRoutes.patch("/seasonal-items/:itemId", requireParent, async (c) => {
  const auth = getAuth(c);
  const body = await readJson<{
    name?: unknown;
    emoji?: unknown;
    points?: unknown;
    archived?: unknown;
  }>(c.req.raw);

  const menu = await updateItem(
    c.env.DB,
    auth.familyId,
    c.req.param("itemId"),
    {
      ...(body.name !== undefined ? { name: asString(body.name, "お手伝いの名前", { max: 40 }) } : {}),
      ...(body.emoji !== undefined ? { emoji: asOptionalString(body.emoji, "絵文字", { max: 8 }) } : {}),
      ...(body.points !== undefined
        ? { points: asInt(body.points, "枚数", { min: 1, max: 50 }) }
        : {}),
      ...(body.archived !== undefined
        ? { archived: asOptionalBool(body.archived, "archived") ?? false }
        : {}),
    },
    await today(c),
  );
  if (!menu) throw notFound();
  return c.json(menu);
});
