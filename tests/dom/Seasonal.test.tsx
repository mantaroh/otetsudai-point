import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BootstrapResponse, GrantResponse, SeasonalMenu } from "../../src/shared/types";

vi.mock("../../src/client/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/client/api")>();
  return {
    ...actual,
    api: {
      bootstrap: vi.fn(),
      grant: vi.fn(),
      revokeGrant: vi.fn(),
      requestRedeem: vi.fn(),
      addChore: vi.fn(),
      seasonalMenus: vi.fn(),
      createSeasonalMenu: vi.fn(),
      updateSeasonalMenu: vi.fn(),
      addSeasonalItem: vi.fn(),
      updateSeasonalItem: vi.fn(),
      // せってい画面の他の欄が呼ぶもの。この画面のテストでは中身を問わない
      bonus: vi.fn(),
      devices: vi.fn(),
      archivedMembers: vi.fn(),
      verifyPin: vi.fn(),
    },
  };
});

import { api } from "../../src/client/api";
import { LedgerScreen } from "../../src/client/screens/Ledger";
import { SettingsTab } from "../../src/client/screens/ParentSettings";
import { CHORE_BATH, HANA, makeBootstrap, makeGrant, makeSheet, renderScreen } from "./helpers";

/**
 * 特別メニュー(期間限定のメニュー)。
 *
 * 子どもの台帳では、期間中だけ いつものお手伝いより上に出て、選ぶと決めた枚数が貼られる。
 * 親設定では、名前と期間を自由に決めて、枚数を話し合いながらその場で変えられる。
 */

const MENU: SeasonalMenu = {
  id: "ssn_1",
  title: "ねんまつ ピカピカ大さくせん",
  startsOn: "2026-12-26",
  endsOn: "2027-01-03",
  status: "active",
  items: [
    { id: "sit_window", name: "まどふき", emoji: "🪟", points: 3 },
    { id: "sit_fan", name: "かんきせん", emoji: "🌀", points: 5 },
  ],
};

let state: BootstrapResponse;

function grantResponse(): GrantResponse {
  return {
    grant: makeGrant({ id: "grt_new", choreId: null, choreLabel: "まどふき", choreEmoji: "🪟", count: 3 }),
    sheets: [],
    becameFull: false,
  };
}

describe("子どもの台帳", () => {
  beforeEach(() => {
    state = makeBootstrap({
      sheets: { [HANA.id]: makeSheet({ capacity: 30, filled: 3 }) },
      seasonalMenus: [MENU],
      bonusToday: { active: false, multiplier: 1, source: "none", dayKey: "2026-12-29" },
    });
    vi.mocked(api.bootstrap).mockImplementation(async () => state);
    vi.mocked(api.grant).mockResolvedValue(grantResponse());
  });

  async function openLedger() {
    const user = userEvent.setup();
    renderScreen(<LedgerScreen memberId={HANA.id} />);
    await screen.findByText("はなのだいちょう");
    return user;
  }

  it("メニューの名前と、いつまでかが出る", async () => {
    await openLedger();

    expect(screen.getByText(/ねんまつ ピカピカ大さくせん/)).toBeInTheDocument();
    expect(screen.getByText("1/3 まで")).toBeInTheDocument();
  });

  it("いつものお手伝いより上に、枚数つきで並ぶ", async () => {
    await openLedger();

    const picker = document.querySelector('[data-zone="chore-picker"]') as HTMLElement;
    const names = within(picker)
      .getAllByRole("button")
      .map((button) => button.textContent);

    expect(names).toEqual([
      "🪟まどふき3まい",
      "🌀かんきせん5まい",
      "🛁おふろそうじ",
      "🐕いぬのさんぽ",
      "➕そのほか",
    ]);
    expect(screen.getByText("いつものお手伝い")).toBeInTheDocument();
  });

  it("期間中のメニューが無ければ、見出しも出ない", async () => {
    state = { ...state, seasonalMenus: [] };
    await openLedger();

    expect(screen.queryByText("いつものお手伝い")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /おふろそうじ/ })).toBeInTheDocument();
  });

  it("選んで押すと、決めた枚数が1回で貼られる", async () => {
    const user = await openLedger();

    await user.click(screen.getByRole("button", { name: /まどふき/ }));
    // 1枚ずつ貼るボタンは出さない。決めた枚数がそのまま貼られる
    expect(screen.queryByRole("button", { name: "シールをはる" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "シールを 3まい はる" }));

    await waitFor(() => expect(api.grant).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.grant).mock.calls[0]![0]).toMatchObject({
      memberId: HANA.id,
      seasonalItemId: "sit_window",
      count: 3,
    });
    expect(vi.mocked(api.grant).mock.calls[0]![0]).not.toHaveProperty("choreId");
  });

  it("押した瞬間に、決めた枚数ぶん貼られて見える", async () => {
    // サーバの返事を待たせて、楽観表示だけを見る
    vi.mocked(api.grant).mockReturnValue(new Promise(() => {}));
    const user = await openLedger();

    await user.click(screen.getByRole("button", { name: /まどふき/ }));
    await user.click(screen.getByRole("button", { name: "シールを 3まい はる" }));

    expect(screen.getByText("あと 24 まい")).toBeInTheDocument();
  });

  it("承認あり運用では「おねがいする」になる", async () => {
    state = { ...state, settings: { ...state.settings, requireApproval: true } };
    const user = await openLedger();

    await user.click(screen.getByRole("button", { name: /かんきせん/ }));

    expect(screen.getByRole("button", { name: "5まい おねがいする" })).toBeInTheDocument();
  });

  it("選んだまま期間がおわったら、選ぶ画面に戻る", async () => {
    // 台帳を開いたまま日付が変わった。次の取り直しでメニューが消える
    const { queryClient } = renderScreen(<LedgerScreen memberId={HANA.id} />);
    const user = userEvent.setup();
    await screen.findByText("はなのだいちょう");
    await user.click(screen.getByRole("button", { name: /まどふき/ }));
    expect(screen.getByRole("button", { name: "シールを 3まい はる" })).toBeInTheDocument();

    state = { ...state, seasonalMenus: [] };
    await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "シールを 3まい はる" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: /おふろそうじ/ })).toBeInTheDocument();
  });

  it("いつものお手伝いは、これまで通り1枚ずつ貼れる", async () => {
    const user = await openLedger();

    await user.click(screen.getByRole("button", { name: /おふろそうじ/ }));
    await user.click(screen.getByRole("button", { name: "シールをはる" }));

    await waitFor(() => expect(api.grant).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.grant).mock.calls[0]![0]).toMatchObject({ choreId: CHORE_BATH.id, count: 1 });
  });
});

describe("親設定", () => {
  let menus: SeasonalMenu[];

  const replace = (menu: SeasonalMenu) => {
    menus = menus.map((current) => (current.id === menu.id ? menu : current));
    return menu;
  };

  beforeEach(() => {
    menus = [MENU];
    state = makeBootstrap({
      auth: { kind: "user", lockedMemberId: null, canActAsParent: true, needsPin: false, userDisplayName: "おとうさん" },
      bonusToday: { active: false, multiplier: 1, source: "none", dayKey: "2026-12-29" },
    });
    vi.mocked(api.bootstrap).mockImplementation(async () => state);
    vi.mocked(api.bonus).mockResolvedValue({ state: state.bonusToday, rules: [] });
    vi.mocked(api.devices).mockResolvedValue([]);
    vi.mocked(api.archivedMembers).mockResolvedValue([]);
    vi.mocked(api.seasonalMenus).mockImplementation(async () => ({ today: "2026-12-29", menus }));
    vi.mocked(api.createSeasonalMenu).mockImplementation(async (body) => {
      const menu: SeasonalMenu = { id: "ssn_new", ...body, status: "upcoming", items: [] };
      menus = [...menus, menu];
      return menu;
    });
    vi.mocked(api.updateSeasonalMenu).mockImplementation(async (menuId, patch) => {
      const current = menus.find((menu) => menu.id === menuId)!;
      if (patch.archived) {
        menus = menus.filter((menu) => menu.id !== menuId);
        return current;
      }
      const { archived: _archived, ...rest } = patch;
      return replace({ ...current, ...rest });
    });
    vi.mocked(api.addSeasonalItem).mockImplementation(async (menuId, body) => {
      const current = menus.find((menu) => menu.id === menuId)!;
      return replace({
        ...current,
        items: [...current.items, { id: "sit_new", name: body.name, emoji: body.emoji ?? null, points: body.points }],
      });
    });
    vi.mocked(api.updateSeasonalItem).mockImplementation(async (itemId, patch) => {
      const current = menus.find((menu) => menu.items.some((item) => item.id === itemId))!;
      return replace({
        ...current,
        items: patch.archived
          ? current.items.filter((item) => item.id !== itemId)
          : current.items.map((item) =>
              item.id === itemId ? { ...item, points: patch.points ?? item.points } : item,
            ),
      });
    });
  });

  it("メニューの名前・期間・状態と、項目ごとの枚数が出る", async () => {
    renderScreen(<SettingsTab />);

    expect(await screen.findByText("ねんまつ ピカピカ大さくせん")).toBeInTheDocument();
    expect(screen.getByText("12/26 から 1/3 まで")).toBeInTheDocument();
    expect(screen.getByText("いま出ています")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "まどふき の枚数" })).getByText("3まい")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "かんきせん の枚数" })).getByText("5まい")).toBeInTheDocument();
  });

  it("＋ を押すと、その場で枚数が1ふえて保存される", async () => {
    renderScreen(<SettingsTab />);

    await userEvent.click(await screen.findByRole("button", { name: "まどふき の枚数をふやす" }));

    await waitFor(() =>
      expect(api.updateSeasonalItem).toHaveBeenCalledWith("sit_window", { points: 4 }, undefined),
    );
    expect(
      await within(screen.getByRole("group", { name: "まどふき の枚数" })).findByText("4まい"),
    ).toBeInTheDocument();
  });

  it("− を押すと1へる。1まいより下には下げられない", async () => {
    menus = [{ ...MENU, items: [{ id: "sit_window", name: "まどふき", emoji: "🪟", points: 2 }] }];
    renderScreen(<SettingsTab />);

    await userEvent.click(await screen.findByRole("button", { name: "まどふき の枚数をへらす" }));

    await waitFor(() =>
      expect(api.updateSeasonalItem).toHaveBeenCalledWith("sit_window", { points: 1 }, undefined),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "まどふき の枚数をへらす" })).toBeDisabled(),
    );
  });

  it("お手伝いを、名前と枚数を決めて足せる", async () => {
    renderScreen(<SettingsTab />);
    const title = MENU.title;

    await userEvent.type(
      await screen.findByLabelText(`${title} に足すお手伝いの名前`),
      "くつばこ",
    );
    await userEvent.click(screen.getByRole("button", { name: `${title} に足すお手伝いの枚数をふやす` }));
    await userEvent.click(screen.getByRole("button", { name: `${title} にお手伝いを追加` }));

    await waitFor(() =>
      expect(api.addSeasonalItem).toHaveBeenCalledWith(
        MENU.id,
        { name: "くつばこ", emoji: "✨", points: 2 },
        undefined,
      ),
    );
    expect(await screen.findByRole("group", { name: "くつばこ の枚数" })).toBeInTheDocument();
  });

  it("お手伝いをはずせる", async () => {
    renderScreen(<SettingsTab />);

    await userEvent.click(await screen.findByRole("button", { name: "かんきせん をはずす" }));

    await waitFor(() =>
      expect(api.updateSeasonalItem).toHaveBeenCalledWith("sit_fan", { archived: true }, undefined),
    );
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "かんきせん の枚数" })).not.toBeInTheDocument(),
    );
  });

  it("名前を自由に付けて、期間を決めて作れる。はじまりの日は今日が入っている", async () => {
    menus = [];
    renderScreen(<SettingsTab />);

    const start = await screen.findByLabelText("はじまりの日");
    await waitFor(() => expect(start).toHaveValue("2026-12-29"));
    await userEvent.type(screen.getByLabelText("あたらしいメニューの名前"), "ふゆやすみ チャレンジ");
    await userEvent.type(screen.getByLabelText("おわりの日"), "2027-01-07");
    await userEvent.click(screen.getByRole("button", { name: "メニューをつくる" }));

    await waitFor(() =>
      expect(api.createSeasonalMenu).toHaveBeenCalledWith(
        { title: "ふゆやすみ チャレンジ", startsOn: "2026-12-29", endsOn: "2027-01-07" },
        undefined,
      ),
    );
    expect(await screen.findByText("ふゆやすみ チャレンジ")).toBeInTheDocument();
  });

  it("名前か、おわりの日が空なら作れない", async () => {
    menus = [];
    renderScreen(<SettingsTab />);

    const create = await screen.findByRole("button", { name: "メニューをつくる" });
    expect(create).toBeDisabled();
    await userEvent.type(screen.getByLabelText("あたらしいメニューの名前"), "大そうじ");
    expect(create).toBeDisabled();
    await userEvent.type(screen.getByLabelText("おわりの日"), "2026-12-31");
    await waitFor(() => expect(create).toBeEnabled());
  });

  it("おわりの日がはじまりの日より前なら作れない", async () => {
    menus = [];
    renderScreen(<SettingsTab />);

    await userEvent.type(await screen.findByLabelText("あたらしいメニューの名前"), "大そうじ");
    await userEvent.type(screen.getByLabelText("おわりの日"), "2026-12-01");

    expect(screen.getByRole("button", { name: "メニューをつくる" })).toBeDisabled();
    expect(screen.getByText(/おわりの日は、はじまりの日より後/)).toBeInTheDocument();
  });

  it("名前と期間を、あとから変えられる", async () => {
    renderScreen(<SettingsTab />);

    await userEvent.click(await screen.findByRole("button", { name: `${MENU.title} を変える` }));
    const name = screen.getByLabelText("メニューの名前");
    await userEvent.clear(name);
    await userEvent.type(name, "おおそうじ ウィーク");
    await userEvent.click(screen.getByRole("button", { name: "ほぞん" }));

    await waitFor(() =>
      expect(api.updateSeasonalMenu).toHaveBeenCalledWith(
        MENU.id,
        { title: "おおそうじ ウィーク", startsOn: "2026-12-26", endsOn: "2027-01-03" },
        undefined,
      ),
    );
    expect(await screen.findByText("おおそうじ ウィーク")).toBeInTheDocument();
  });

  it("しまうと一覧から消える", async () => {
    renderScreen(<SettingsTab />);

    await userEvent.click(await screen.findByRole("button", { name: `${MENU.title} を変える` }));
    // お手伝いメニューの編集にも「しまう」があるが、そちらは開いていない
    await userEvent.click(screen.getByRole("button", { name: "しまう" }));

    await waitFor(() =>
      expect(api.updateSeasonalMenu).toHaveBeenCalledWith(MENU.id, { archived: true }, undefined),
    );
    await waitFor(() => expect(screen.queryByText(MENU.title)).not.toBeInTheDocument());
  });
});
