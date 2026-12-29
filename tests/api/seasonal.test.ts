import { describe, expect, it } from "vitest";
import { Client, claimPath, createHousehold, currentSheet, uuid, type Household } from "./client";
import type { BootstrapResponse, Chore, SeasonalMenu } from "../../src/shared/types";

/**
 * 特別メニュー(期間限定のメニュー)。
 *
 * 押さえたいのは3つ。
 *   - 期間中だけ、子どもの台帳(bootstrap)に出る
 *   - 選ぶと、家族で決めた枚数がそのまま貼られる(画面が送ってきた枚数は使わない)
 *   - 期間の外では、古い画面から押されても貼れない
 */

/** 家庭のローカル日付(既定は Asia/Tokyo)で、今日から offset 日ずらした 'YYYY-MM-DD' */
function day(offset = 0): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [year, month, date] = today.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + offset)).toISOString().slice(0, 10);
}

async function createMenu(
  home: Household,
  overrides: { title?: string; startsOn?: string; endsOn?: string } = {},
): Promise<SeasonalMenu> {
  const result = await home.client.post("/api/seasonal-menus", {
    title: overrides.title ?? "ねんまつ ピカピカ大さくせん",
    startsOn: overrides.startsOn ?? day(-1),
    endsOn: overrides.endsOn ?? day(3),
  });
  if (result.status !== 201) throw new Error(`メニューの作成に失敗: ${JSON.stringify(result.body)}`);
  return result.body as SeasonalMenu;
}

async function addItem(
  home: Household,
  menuId: string,
  name = "まどふき",
  points = 3,
): Promise<SeasonalMenu> {
  const result = await home.client.post(`/api/seasonal-menus/${menuId}/items`, {
    name,
    emoji: "🪟",
    points,
  });
  if (result.status !== 201) throw new Error(`項目の追加に失敗: ${JSON.stringify(result.body)}`);
  return result.body as SeasonalMenu;
}

async function visibleMenus(client: Client): Promise<SeasonalMenu[]> {
  return ((await client.get("/api/bootstrap")).body as BootstrapResponse).seasonalMenus;
}

function stickSeasonal(client: Client, memberId: string, seasonalItemId: string, count = 1) {
  return client.post("/api/grants", { memberId, seasonalItemId, count, requestId: uuid() });
}

describe("期間中だけ台帳に出る", () => {
  it("今日が期間に入っていれば、名前・期間・項目ごと出る", async () => {
    const home = await createHousehold();
    const menu = await addItem(home, (await createMenu(home)).id);

    const visible = await visibleMenus(home.client);

    expect(visible).toHaveLength(1);
    expect(visible[0]).toMatchObject({
      id: menu.id,
      title: "ねんまつ ピカピカ大さくせん",
      startsOn: day(-1),
      endsOn: day(3),
      status: "active",
    });
    expect(visible[0]!.items).toMatchObject([{ name: "まどふき", emoji: "🪟", points: 3 }]);
  });

  it("はじまりの日とおわりの日は、当日を含む", async () => {
    const home = await createHousehold();
    await addItem(home, (await createMenu(home, { startsOn: day(0), endsOn: day(0) })).id);

    expect(await visibleMenus(home.client)).toHaveLength(1);
  });

  it("まだはじまっていないメニューは出ない", async () => {
    const home = await createHousehold();
    await addItem(home, (await createMenu(home, { startsOn: day(1), endsOn: day(5) })).id);

    expect(await visibleMenus(home.client)).toHaveLength(0);
  });

  it("おわったメニューは出ない", async () => {
    const home = await createHousehold();
    await addItem(home, (await createMenu(home, { startsOn: day(-5), endsOn: day(-1) })).id);

    expect(await visibleMenus(home.client)).toHaveLength(0);
  });

  it("項目が無いメニューは出ない", async () => {
    // 見出しだけ出ても、押すものが無い
    const home = await createHousehold();
    await createMenu(home);

    expect(await visibleMenus(home.client)).toHaveLength(0);
  });

  it("おわったメニューも、期間を変えればまた出る", async () => {
    // 来年、同じメニューをもう一度使う
    const home = await createHousehold();
    const menu = await addItem(home, (await createMenu(home, { startsOn: day(-5), endsOn: day(-1) })).id);

    const updated = await home.client.patch(`/api/seasonal-menus/${menu.id}`, { endsOn: day(2) });

    expect(updated.status).toBe(200);
    expect(updated.body.status).toBe("active");
    expect(await visibleMenus(home.client)).toHaveLength(1);
  });

  it("いつものお手伝いの並びは変わらない", async () => {
    // いつものメニューにある名前を、特別メニューに別の枚数で入れてもぶつからない
    const home = await createHousehold();
    const before = (await home.client.get("/api/chores")).body as Chore[];

    await addItem(home, (await createMenu(home)).id, before[0]!.name, 5);

    const after = (await home.client.get("/api/chores")).body as Chore[];
    expect(after).toEqual(before);
  });

  it("子の端末にも出る", async () => {
    const home = await createHousehold();
    await addItem(home, (await createMenu(home)).id);
    const invite = await home.client.post("/api/devices/invites", {
      kind: "shared",
      label: "リビングのタブレット",
    });
    const tablet = new Client();
    await tablet.post(claimPath(invite.body.url));

    expect(await visibleMenus(tablet)).toHaveLength(1);
  });
});

describe("決めた枚数がそのまま貼られる", () => {
  it("画面が送ってきた枚数ではなく、メニューの枚数になる", async () => {
    const home = await createHousehold({ capacity: 30 });
    const child = home.children[0]!;
    const item = (await addItem(home, (await createMenu(home)).id, "まどふき", 3)).items[0]!;

    const result = await stickSeasonal(home.client, child.id, item.id, 50);

    expect(result.status).toBe(201);
    expect(result.body.grant).toMatchObject({
      count: 3,
      baseCount: 3,
      choreId: null,
      choreLabel: "まどふき",
      choreEmoji: "🪟",
    });
    expect((await currentSheet(home.client, child.id)).filled).toBe(3);
  });

  it("2倍デーなら、決めた枚数の2倍", async () => {
    const home = await createHousehold({ capacity: 30 });
    const child = home.children[0]!;
    const item = (await addItem(home, (await createMenu(home)).id, "まどふき", 3)).items[0]!;
    await home.client.post("/api/bonus/today");

    const result = await stickSeasonal(home.client, child.id, item.id);

    expect(result.body.grant).toMatchObject({ count: 6, baseCount: 3, multiplier: 2 });
  });

  it("枚数を変えると、次からその枚数になる", async () => {
    const home = await createHousehold({ capacity: 30 });
    const child = home.children[0]!;
    const item = (await addItem(home, (await createMenu(home)).id, "まどふき", 3)).items[0]!;

    const updated = await home.client.patch(`/api/seasonal-items/${item.id}`, { points: 5 });
    const result = await stickSeasonal(home.client, child.id, item.id);

    expect(updated.body.items[0].points).toBe(5);
    expect(result.body.grant.count).toBe(5);
  });

  it("履歴には、貼ったときの名前で残る", async () => {
    const home = await createHousehold({ capacity: 30 });
    const child = home.children[0]!;
    const item = (await addItem(home, (await createMenu(home)).id, "まどふき", 2)).items[0]!;
    await stickSeasonal(home.client, child.id, item.id);

    // あとで名前を変えても、はずしても、記録は書き換わらない
    await home.client.patch(`/api/seasonal-items/${item.id}`, { name: "まどをふく", archived: true });

    const history = await home.client.get(`/api/members/${child.id}/history`);
    expect(history.body[0]).toMatchObject({ choreLabel: "まどふき", count: 2 });
  });
});

describe("期間の外や、はずしたものは貼れない", () => {
  it("まだはじまっていないメニューは貼れない", async () => {
    const home = await createHousehold();
    const child = home.children[0]!;
    const item = (await addItem(home, (await createMenu(home, { startsOn: day(1), endsOn: day(5) })).id))
      .items[0]!;

    const result = await stickSeasonal(home.client, child.id, item.id);

    expect(result.status).toBe(400);
    expect((await currentSheet(home.client, child.id)).filled).toBe(0);
  });

  it("おわったメニューは貼れない", async () => {
    // 台帳を開いたまま日付が変わった端末が、きのうまでのメニューを押してくる
    const home = await createHousehold();
    const child = home.children[0]!;
    const menu = await addItem(home, (await createMenu(home)).id);
    await home.client.patch(`/api/seasonal-menus/${menu.id}`, { startsOn: day(-5), endsOn: day(-1) });

    const result = await stickSeasonal(home.client, child.id, menu.items[0]!.id);

    expect(result.status).toBe(400);
    expect((await currentSheet(home.client, child.id)).filled).toBe(0);
  });

  it("はずした項目は貼れず、台帳からも消える", async () => {
    const home = await createHousehold();
    const child = home.children[0]!;
    const menu = await addItem(home, (await createMenu(home)).id);
    await home.client.patch(`/api/seasonal-items/${menu.items[0]!.id}`, { archived: true });

    const result = await stickSeasonal(home.client, child.id, menu.items[0]!.id);

    expect(result.status).toBe(404);
    expect(await visibleMenus(home.client)).toHaveLength(0);
  });

  it("しまったメニューは貼れず、一覧からも消える", async () => {
    const home = await createHousehold();
    const child = home.children[0]!;
    const menu = await addItem(home, (await createMenu(home)).id);
    await home.client.patch(`/api/seasonal-menus/${menu.id}`, { archived: true });

    const result = await stickSeasonal(home.client, child.id, menu.items[0]!.id);
    const listed = await home.client.get("/api/seasonal-menus");

    expect(result.status).toBe(404);
    expect(listed.body.menus).toHaveLength(0);
    expect(await visibleMenus(home.client)).toHaveLength(0);
  });
});

describe("親設定の一覧", () => {
  it("いま出ているもの、これから、おわったもの、の順に並ぶ", async () => {
    const home = await createHousehold();
    await createMenu(home, { title: "おわった", startsOn: day(-9), endsOn: day(-7) });
    await createMenu(home, { title: "これから", startsOn: day(7), endsOn: day(9) });
    await createMenu(home, { title: "いま", startsOn: day(-1), endsOn: day(1) });

    const listed = await home.client.get("/api/seasonal-menus");

    expect(listed.body.today).toBe(day(0));
    expect((listed.body.menus as SeasonalMenu[]).map((menu) => [menu.title, menu.status])).toEqual([
      ["いま", "active"],
      ["これから", "upcoming"],
      ["おわった", "ended"],
    ]);
  });

  it("項目は足した順に並ぶ", async () => {
    const home = await createHousehold();
    const menu = await createMenu(home);
    await addItem(home, menu.id, "まどふき", 3);
    await addItem(home, menu.id, "かんきせん", 5);
    const last = await addItem(home, menu.id, "くつばこ", 2);

    expect(last.items.map((item) => item.name)).toEqual(["まどふき", "かんきせん", "くつばこ"]);
  });

  it("名前は自由に付けられ、あとから変えられる", async () => {
    const home = await createHousehold();
    const menu = await createMenu(home, { title: "なつやすみ スペシャル" });

    const updated = await home.client.patch(`/api/seasonal-menus/${menu.id}`, { title: "ふゆやすみ" });

    expect(menu.title).toBe("なつやすみ スペシャル");
    expect(updated.body.title).toBe("ふゆやすみ");
  });
});

describe("入力の確認", () => {
  it("おわりの日がはじまりの日より前なら断る", async () => {
    const home = await createHousehold();
    const result = await home.client.post("/api/seasonal-menus", {
      title: "大そうじ",
      startsOn: day(3),
      endsOn: day(1),
    });
    expect(result.status).toBe(400);
  });

  it("片方の日付だけ変えて前後が逆になる場合も断る", async () => {
    const home = await createHousehold();
    const menu = await createMenu(home, { startsOn: day(0), endsOn: day(3) });

    const result = await home.client.patch(`/api/seasonal-menus/${menu.id}`, { startsOn: day(5) });

    expect(result.status).toBe(400);
  });

  it("存在しない日付や、名前が空のものは断る", async () => {
    const home = await createHousehold();
    const post = (body: unknown) => home.client.post("/api/seasonal-menus", body);

    expect((await post({ title: "大そうじ", startsOn: "2026-02-30", endsOn: "2026-03-01" })).status).toBe(400);
    expect((await post({ title: "大そうじ", startsOn: "12/29", endsOn: "2026-12-31" })).status).toBe(400);
    expect((await post({ title: "  ", startsOn: day(0), endsOn: day(1) })).status).toBe(400);
  });

  it("枚数は 1〜50 まい", async () => {
    const home = await createHousehold();
    const menu = await createMenu(home);
    const post = (points: number) =>
      home.client.post(`/api/seasonal-menus/${menu.id}/items`, { name: "まどふき", points });

    expect((await post(0)).status).toBe(400);
    expect((await post(51)).status).toBe(400);
    expect((await post(50)).status).toBe(201);
  });
});

describe("決められるのは親だけ、見えるのは自分の家庭だけ", () => {
  it("子の端末からは作れない・変えられない", async () => {
    const home = await createHousehold();
    const menu = await addItem(home, (await createMenu(home)).id);
    const invite = await home.client.post("/api/devices/invites", {
      kind: "shared",
      label: "リビングのタブレット",
    });
    const tablet = new Client();
    await tablet.post(claimPath(invite.body.url));

    const created = await tablet.post("/api/seasonal-menus", {
      title: "ぜんぶ50まい",
      startsOn: day(0),
      endsOn: day(1),
    });
    const changed = await tablet.patch(`/api/seasonal-items/${menu.items[0]!.id}`, { points: 50 });

    // PIN を求められる(親操作の入口)。枚数は変わっていない
    expect(created.status).toBe(401);
    expect(created.body.error).toBe("pin_required");
    expect(changed.status).toBe(401);
    expect((await visibleMenus(home.client))[0]!.items[0]!.points).toBe(3);
  });

  it("他の家庭のメニューは、見えず、足せず、変えられず、貼れない", async () => {
    const victim = await createHousehold();
    const menu = await addItem(victim, (await createMenu(victim)).id);
    const attacker = await createHousehold();
    const item = menu.items[0]!;

    expect((await attacker.client.get("/api/seasonal-menus")).body.menus).toHaveLength(0);
    expect(await visibleMenus(attacker.client)).toHaveLength(0);
    expect(
      (await attacker.client.post(`/api/seasonal-menus/${menu.id}/items`, { name: "x", points: 1 })).status,
    ).toBe(404);
    expect((await attacker.client.patch(`/api/seasonal-menus/${menu.id}`, { title: "x" })).status).toBe(404);
    expect((await attacker.client.patch(`/api/seasonal-items/${item.id}`, { points: 50 })).status).toBe(404);
    expect((await stickSeasonal(attacker.client, attacker.children[0]!.id, item.id)).status).toBe(404);

    // 何も変わっていない
    expect((await visibleMenus(victim.client))[0]!.items).toMatchObject([{ name: "まどふき", points: 3 }]);
  });
});

describe("持ち出しと削除", () => {
  it("書き出しに、メニューと項目が含まれる", async () => {
    const home = await createHousehold();
    await addItem(home, (await createMenu(home)).id);

    const exported = await home.client.get("/api/export");

    expect(exported.body.data.seasonal_menus).toHaveLength(1);
    expect(exported.body.data.seasonal_items).toHaveLength(1);
  });

  it("特別メニューから貼った記録があっても、家庭を削除できる", async () => {
    // grants → seasonal_items → seasonal_menus の参照があるので、消す順を間違えると落ちる
    const home = await createHousehold();
    const item = (await addItem(home, (await createMenu(home)).id)).items[0]!;
    await stickSeasonal(home.client, home.children[0]!.id, item.id);

    const result = await home.client.del(`/api/families/${home.familyId}`);

    expect(result.status).toBe(200);
  });
});
