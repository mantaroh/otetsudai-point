import { expect, test } from "@playwright/test";
import { collectPageErrors, createHouseholdViaApi } from "./helpers";

/**
 * 特別メニュー(期間限定のメニュー)の通し。
 *
 * 「親が名前と期間を決めて、枚数を決めたお手伝いを足すと、
 *   子の台帳でいつものお手伝いより上に出て、決めた枚数が貼られる」までを見る。
 */

/** 家庭のローカル日付で、今日から offset 日ずらした 'YYYY-MM-DD' */
function day(offset: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date());
  const [year, month, date] = today.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + offset)).toISOString().slice(0, 10);
}

test("親が作った 特別メニューが、子の台帳のいちばん上に出て、決めた枚数が貼られる", async ({
  page,
}, testInfo) => {
  const errors = collectPageErrors(page);
  const home = await createHouseholdViaApi(page, { capacity: 20 });
  const hana = home.children[0]!;
  const title = "ねんまつ ピカピカ大さくせん";

  // ── 親が、名前と期間を決めて作る ───────────
  await page.goto("/parent");
  await page.getByRole("button", { name: "せってい" }).click();
  await page.getByLabel("あたらしいメニューの名前").fill(title);
  // はじまりの日は、何もしなければ今日
  await expect(page.getByLabel("はじまりの日", { exact: true })).toHaveValue(day(0));
  await page.getByLabel("おわりの日", { exact: true }).fill(day(5));
  await page.getByRole("button", { name: "メニューをつくる" }).click();
  await expect(page.getByText("いま出ています")).toBeVisible();

  // ── お手伝いを足して、枚数を話し合いながら決める ──
  await page.getByLabel(`${title} に足すお手伝いの名前`).fill("まどふき");
  await page.getByRole("button", { name: `${title} にお手伝いを追加` }).click();
  const points = page.getByRole("group", { name: "まどふき の枚数" });
  await expect(points).toContainText("1まい");

  // 「やっぱり3まいにしよう」
  await page.getByRole("button", { name: "まどふき の枚数をふやす" }).click();
  await expect(points).toContainText("2まい");
  await page.getByRole("button", { name: "まどふき の枚数をふやす" }).click();
  await expect(points).toContainText("3まい");
  await page.screenshot({ path: testInfo.outputPath("settings.png"), fullPage: true });

  // ── 子の台帳では、いつものお手伝いより上に出る ──
  await page.goto(`/m/${hana.id}`);
  await expect(page.getByText(title)).toBeVisible();
  const buttons = page.locator('[data-zone="chore-picker"] button');
  await expect(buttons.first()).toContainText("まどふき");
  await expect(buttons.first()).toContainText("3まい");
  await page.screenshot({ path: testInfo.outputPath("ledger-picker.png") });

  // ── 選んで1回押すと、決めた3枚が貼られる ────
  await buttons.first().click();
  const granted = page.waitForResponse(
    (response) => response.url().endsWith("/api/grants") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "シールを 3まい はる" }).click();
  expect((await granted).status()).toBe(201);
  await page.screenshot({ path: testInfo.outputPath("ledger-stick.png") });

  // 楽観表示ではなく、サーバに保存されたぶんを数える
  await page.reload();
  await expect(page.getByTestId("sticker")).toHaveCount(3);

  expect(errors).toEqual([]);
});
