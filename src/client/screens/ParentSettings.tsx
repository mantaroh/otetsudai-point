import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  BonusRule,
  BonusState,
  Chore,
  FamilySettings,
  Member,
  SeasonalItem,
  SeasonalMenu,
} from "../../shared/types";
import { api, ApiError } from "../api";
import { QrCode } from "../components/QrCode";
import { withExternalBrowser } from "../lib/inviteUrl";
import { useBootstrap, useRefreshBootstrap } from "../hooks";
import { useScreen } from "../lib/telemetry";
import { usePin } from "../pin";

/**
 * せってい。
 *
 * 家庭ごとに変わるルールはすべてここから触れる。
 * 「設定は存在するが画面から変えられない」状態を作らないことを優先していて、
 * 見た目より、必要な操作が全部そろっていることを重視している。
 */
export function SettingsTab() {
  const { data } = useBootstrap();
  useScreen("parent-settings");
  if (!data) return null;

  return (
    <div className="space-y-6">
      <MembersSection />
      <RulesSection />
      <BonusSection />
      <PinSection />
      <DevicesSection />
      <SeasonalSection />
      <ChoresSection />
      <DataSection />

      <button
        type="button"
        onClick={async () => {
          await api.signOut();
          window.location.href = "/";
        }}
        className="w-full py-3 text-sm text-ink-soft underline"
      >
        ログアウト
      </button>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="paper-card p-5">
      <h2 className="font-bold">{title}</h2>
      {hint && <p className="mt-1 text-sm text-ink-soft">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

// ── 家族 ──────────────────────────────────────

const AVATARS = ["🙂", "😄", "🐱", "🐶", "🦊", "🐰", "🐼", "🦁", "🐸", "🐧", "👤", "⭐"];
const COLORS = ["#ff8fab", "#5bc0eb", "#9bc53d", "#fa9f42", "#a06cd5", "#7c6f5a"];

/**
 * 家族の名前・アイコン・色。
 *
 * 名前は変わる。呼び名が変わることもあれば、下の子が自分で決め直すこともある。
 * 名前は表示のためだけに持っているので、変えると過去の履歴の表示も新しい名前になる
 * (同じ人のままなので、それでよい)。
 */
function MembersSection() {
  const { data } = useBootstrap();
  const { withPin } = usePin();
  const refresh = useRefreshBootstrap();
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const archived = useQuery({
    queryKey: ["members", "archived"],
    queryFn: () => api.archivedMembers(),
    retry: false,
  });

  if (!data) return null;

  async function run(action: (pin?: string) => Promise<unknown>) {
    setError(null);
    try {
      await withPin(action);
      await Promise.all([refresh(), archived.refetch()]);
      setEditing(null);
      setAdding(false);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
      return false;
    }
  }

  const save = (memberId: string, patch: { name: string; avatar: string; color: string }) =>
    run((pin) => api.updateMember(memberId, patch, pin));

  async function remove(member: Member) {
    const confirmed = confirm(
      `「${member.name}」を家族からはずしますか?\n\n` +
        "これまでの記録は残ります。せってい画面からいつでも戻せます。",
    );
    if (!confirmed) return;
    await run((pin) => api.removeMember(member.id, {}, pin));
  }

  return (
    <Section title="家族" hint="名前やアイコンは、あとから変えられます。">
      <ul className="space-y-1">
        {data.members.map((member) =>
          editing === member.id ? (
            <li key={member.id}>
              <MemberEditor
                member={member}
                onCancel={() => setEditing(null)}
                onSave={save}
                onRemove={() => remove(member)}
              />
            </li>
          ) : (
            <li key={member.id}>
              <button
                type="button"
                onClick={() => setEditing(member.id)}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-paper-deep"
              >
                <Avatar member={member} />
                <span className="flex-1 truncate font-bold">{member.name}</span>
                <Badge>{member.role === "child" ? "こども" : "おうちの人"}</Badge>
                <span className="text-xs text-ink-soft">変える</span>
              </button>
            </li>
          ),
        )}
      </ul>

      {adding ? (
        <div className="mt-2">
          <MemberAdder
            onCancel={() => setAdding(false)}
            onSave={(body) => run((pin) => api.addMember(body, pin))}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="mt-3 w-full rounded-xl border-2 border-dashed border-line py-3 text-sm"
        >
          ＋ 家族をふやす
        </button>
      )}

      {archived.isError && (
        <button
          type="button"
          onClick={() => void archived.refetch()}
          className="mt-3 w-full rounded-xl bg-paper-deep py-3 text-sm"
        >
          しまってある人を見る
        </button>
      )}

      {archived.data && archived.data.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <p className="text-sm font-bold">しまってある人</p>
          <p className="mt-0.5 text-xs text-ink-soft">
            記録は残っています。戻すと、そのときの台帳から続けられます。
          </p>
          <ul className="mt-2 space-y-1">
            {archived.data.map((member) => (
              <li key={member.id} className="flex items-center gap-3 rounded-lg bg-paper-deep p-2">
                <Avatar member={member} />
                <span className="flex-1 truncate text-sm">{member.name}</span>
                <button
                  type="button"
                  onClick={() =>
                    void run((pin) => api.removeMember(member.id, { purge: true }, pin))
                  }
                  className="rounded-lg bg-card px-3 py-2 text-xs"
                >
                  完全に削除
                </button>
                <button
                  type="button"
                  onClick={() => void run((pin) => api.restoreMember(member.id, pin))}
                  className="rounded-lg bg-accent px-3 py-2 text-xs font-bold text-white"
                >
                  もどす
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
    </Section>
  );
}

function Avatar({ member }: { member: Member }) {
  return (
    <span
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg"
      style={{ backgroundColor: member.color ?? "#e5d8c0" }}
    >
      {member.avatar ?? "🙂"}
    </span>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="shrink-0 rounded-full bg-paper-deep px-2 py-0.5 text-xs text-ink-soft">
      {children}
    </span>
  );
}

/** 家族を増やすときの入力。子どもなら、追加した時点で1冊目の台帳が始まる */
function MemberAdder({
  onCancel,
  onSave,
}: {
  onCancel: () => void;
  onSave: (body: { name: string; role: "child" | "parent"; avatar: string }) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [role, setRole] = useState<"child" | "parent">("child");
  const [avatar, setAvatar] = useState(AVATARS[1]!);
  const [busy, setBusy] = useState(false);

  return (
    <div className="rounded-xl bg-paper-deep p-3">
      <div className="flex gap-2" role="group" aria-label="どちらを追加するか">
        {(
          [
            ["child", "こども"],
            ["parent", "おうちの人"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={role === value}
            onClick={() => {
              setRole(value);
              setAvatar(value === "child" ? AVATARS[1]! : "👤");
            }}
            className={`flex-1 rounded-lg py-2 text-sm font-bold ${
              role === value ? "bg-accent text-white" : "bg-card"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <input
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="名前"
        maxLength={20}
        aria-label="あたらしい家族の名前"
        className="input mt-2"
      />

      <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="アイコン">
        {AVATARS.map((candidate) => (
          <button
            key={candidate}
            type="button"
            aria-label={`アイコン ${candidate}`}
            aria-pressed={avatar === candidate}
            onClick={() => setAvatar(candidate)}
            className={`h-9 w-9 rounded-lg text-lg ${
              avatar === candidate ? "bg-accent/20 ring-2 ring-accent" : "bg-card"
            }`}
          >
            {candidate}
          </button>
        ))}
      </div>

      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onCancel} className="flex-1 rounded-lg bg-card py-2 text-sm">
          やめる
        </button>
        <button
          type="button"
          disabled={!name.trim() || busy}
          onClick={async () => {
            setBusy(true);
            const ok = await onSave({ name: name.trim(), role, avatar });
            if (!ok) setBusy(false);
          }}
          className="flex-1 rounded-lg bg-accent py-2 text-sm font-bold text-white disabled:opacity-40"
        >
          ふやす
        </button>
      </div>

      {role === "child" && (
        <p className="mt-2 text-xs text-ink-soft">
          追加すると、その場で1さつめの台帳がはじまります。
        </p>
      )}
    </div>
  );
}

function MemberEditor({
  member,
  onCancel,
  onSave,
  onRemove,
}: {
  member: Member;
  onCancel: () => void;
  onSave: (memberId: string, patch: { name: string; avatar: string; color: string }) => void;
  onRemove: () => void;
}) {
  const [name, setName] = useState(member.name);
  const [avatar, setAvatar] = useState(member.avatar ?? "🙂");
  const [color, setColor] = useState(member.color ?? COLORS[0]!);

  return (
    <div className="rounded-xl bg-paper-deep p-3">
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={20}
        aria-label="名前"
        className="input"
      />

      <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="アイコン">
        {AVATARS.map((candidate) => (
          <button
            key={candidate}
            type="button"
            aria-label={`アイコン ${candidate}`}
            aria-pressed={avatar === candidate}
            onClick={() => setAvatar(candidate)}
            className={`h-9 w-9 rounded-lg text-lg ${
              avatar === candidate ? "bg-accent/20 ring-2 ring-accent" : "bg-card"
            }`}
          >
            {candidate}
          </button>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="いろ">
        {COLORS.map((candidate) => (
          <button
            key={candidate}
            type="button"
            aria-label={`いろ ${candidate}`}
            aria-pressed={color === candidate}
            onClick={() => setColor(candidate)}
            className={`h-8 w-8 rounded-full ${
              color === candidate ? "ring-2 ring-ink ring-offset-2" : ""
            }`}
            style={{ backgroundColor: candidate }}
          />
        ))}
      </div>

      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onCancel} className="flex-1 rounded-lg bg-card py-2 text-sm">
          やめる
        </button>
        <button
          type="button"
          disabled={!name.trim()}
          onClick={() => onSave(member.id, { name: name.trim(), avatar, color })}
          className="flex-1 rounded-lg bg-accent py-2 text-sm font-bold text-white disabled:opacity-40"
        >
          ほぞん
        </button>
      </div>

      <p className="mt-2 text-xs text-ink-soft">
        名前を変えると、これまでの記録の表示も新しい名前になります。
      </p>

      <button
        type="button"
        onClick={onRemove}
        className="mt-3 w-full rounded-lg border border-line py-2 text-xs text-ink-soft"
      >
        この人を家族からはずす
      </button>
    </div>
  );
}

function useSettingsMutation() {
  const { withPin } = usePin();
  const refresh = useRefreshBootstrap();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(patch: Partial<FamilySettings>) {
    setBusy(true);
    setError(null);
    try {
      await withPin((pin) => api.updateSettings(patch, pin));
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
    } finally {
      setBusy(false);
    }
  }

  return { run, error, busy };
}

// ── ルール ────────────────────────────────────

const CAPACITY_CHOICES = [10, 20, 30, 50];

function RulesSection() {
  const { data } = useBootstrap();
  const { run, error, busy } = useSettingsMutation();
  const [custom, setCustom] = useState("");
  if (!data) return null;

  const { settings } = data;

  return (
    <Section title="この家庭のルール">
      <div className="space-y-4">
        <Toggle
          label="シールに親の承認をもとめる"
          hint="オフなら、子が押した瞬間に貼られます(うちの運用)"
          value={settings.requireApproval}
          disabled={busy}
          onChange={() => run({ requireApproval: !settings.requireApproval })}
        />
        <Toggle
          label="子どもが自分で貼れる"
          hint="オフにすると、おうちの人しか貼れなくなります"
          value={settings.allowSelfGrant}
          disabled={busy}
          onChange={() => run({ allowSelfGrant: !settings.allowSelfGrant })}
        />
        <Toggle
          label="きょうだいの台帳が見える"
          value={settings.siblingsVisible}
          disabled={busy}
          onChange={() => run({ siblingsVisible: !settings.siblingsVisible })}
        />
      </div>

      <div className="mt-6" role="group" aria-label="台帳1さつのマス数">
        <p className="text-sm font-bold">
          台帳1さつのマス数(いまは {settings.capacity} マス)
        </p>
        <p className="mt-0.5 text-xs text-ink-soft">
          変えても、使いかけの台帳はそのままです。次に始まる台帳から新しいマス数になります。
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {CAPACITY_CHOICES.map((value) => (
            <button
              key={value}
              type="button"
              disabled={busy}
              aria-pressed={settings.capacity === value}
              onClick={() => run({ capacity: value })}
              className={`min-w-16 flex-1 rounded-xl py-3 font-bold disabled:opacity-40 ${
                settings.capacity === value ? "bg-accent text-white" : "bg-paper-deep"
              }`}
            >
              {value}
            </button>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          <input
            value={custom}
            onChange={(event) => setCustom(event.target.value.replace(/\D/g, "").slice(0, 3))}
            inputMode="numeric"
            placeholder="そのほかの数"
            aria-label="そのほかのマス数"
            className="input flex-1"
          />
          <button
            type="button"
            disabled={busy || !custom || Number(custom) < 1 || Number(custom) > 200}
            onClick={() => {
              run({ capacity: Number(custom) });
              setCustom("");
            }}
            className="rounded-xl bg-paper-deep px-5 font-bold disabled:opacity-40"
          >
            決定
          </button>
        </div>
      </div>

      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
    </Section>
  );
}

// ── ポイント2倍デー ──────────────────────────────

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

/**
 * ポイント2倍デー。
 *
 * 単発(今日だけ)と定期(毎週・毎月)を1か所で扱う。
 * 定期の設定で2倍になっている日は、単発の取り消しでは戻せないので、
 * トグルを出さずに理由だけを見せる。
 */
function BonusSection() {
  const { withPin } = usePin();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["bonus"], queryFn: () => api.bonus() });
  const [dayOfMonth, setDayOfMonth] = useState("");
  const [busy, setBusy] = useState(false);

  const state = query.data?.state;
  const rules = query.data?.rules ?? [];

  // 他の設定は useSettingsMutation() のように bootstrap の refresh() で反映するが、
  // ここはそれをしない。「今日だけ」の on/off は結果に新しい state がそのまま
  // 返ってくるので、それをそのままキャッシュへ書く方が、refetch を待つ間だけ
  // 古い表示が一瞬見える(stale-UI flash)のを避けられる。
  // ルールの追加・削除は state を返さないので、そのときだけ refetch() で取り直す。
  async function run(action: (pin?: string) => Promise<unknown>) {
    setBusy(true);
    try {
      const result = await withPin(action);
      if (result && typeof result === "object" && "state" in result) {
        const nextState = (result as { state: BonusState }).state;
        queryClient.setQueryData<{ state: BonusState; rules: BonusRule[] }>(
          ["bonus"],
          (prev) => ({ rules: prev?.rules ?? [], state: nextState }),
        );
      } else {
        await query.refetch();
      }
    } finally {
      setBusy(false);
    }
  }

  const weekly = new Map(rules.filter((rule) => rule.kind === "weekly").map((r) => [r.weekday, r]));
  const monthly = rules.filter((rule) => rule.kind === "monthly");

  return (
    <Section title="ポイント2倍デー" hint="お手伝い1回で、シールが2まい貼られます">
      {state?.active ? (
        <p className="font-bold">今日はポイント2倍です</p>
      ) : (
        <p className="text-ink-soft">今日はふつうの1倍です</p>
      )}

      {state?.active && state.source !== "once" ? (
        <p className="mt-2 text-sm text-ink-soft">
          {state.source === "weekly"
            ? `毎週${WEEKDAYS[new Date(`${state.dayKey}T00:00:00Z`).getUTCDay()]}曜日の設定で2倍になっています`
            : "毎月の設定で2倍になっています"}
          。やめるときは下の設定を消してください。
        </p>
      ) : state?.active ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => run((pin) => api.disableBonusToday(pin))}
          className="mt-3 w-full rounded-xl bg-paper-deep py-3 text-sm font-bold disabled:opacity-40"
        >
          今日の2倍をやめる
        </button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => run((pin) => api.enableBonusToday(pin))}
          className="mt-3 w-full rounded-xl bg-accent py-3 text-sm font-bold text-white disabled:opacity-40"
        >
          今日をポイント2倍にする
        </button>
      )}

      <h3 className="mt-6 text-sm font-bold">毎週きまった曜日</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        {WEEKDAYS.map((label, weekday) => {
          const rule = weekly.get(weekday);
          return (
            <button
              key={weekday}
              type="button"
              disabled={busy}
              aria-pressed={rule !== undefined}
              onClick={() =>
                run((pin) =>
                  rule
                    ? api.removeBonusRule(rule.id, pin)
                    : api.addBonusRule({ kind: "weekly", weekday }, pin),
                )
              }
              className={`rounded-lg px-3 py-2 text-sm font-bold disabled:opacity-40 ${
                rule ? "bg-accent text-white" : "bg-card"
              }`}
            >
              {rule ? `毎週${label}曜日 を削除` : `毎週 ${label}曜日`}
            </button>
          );
        })}
      </div>

      <h3 className="mt-6 text-sm font-bold">毎月きまった日</h3>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="text-sm text-ink-soft" htmlFor="bonus-day-of-month">
          毎月の日にち
        </label>
        <input
          id="bonus-day-of-month"
          inputMode="numeric"
          value={dayOfMonth}
          onChange={(event) => setDayOfMonth(event.target.value.replace(/\D/g, "").slice(0, 2))}
          className="input w-20"
        />
        <button
          type="button"
          disabled={busy || dayOfMonth === "" || Number(dayOfMonth) < 1 || Number(dayOfMonth) > 31}
          onClick={() =>
            run(async (pin) => {
              await api.addBonusRule({ kind: "monthly", dayOfMonth: Number(dayOfMonth) }, pin);
              setDayOfMonth("");
            })
          }
          className="rounded-xl bg-paper-deep px-5 py-2 text-sm font-bold disabled:opacity-40"
        >
          毎月の日を追加
        </button>
      </div>
      <ul className="mt-2 space-y-1">
        {monthly.map((rule) => (
          <li
            key={rule.id}
            className="flex items-center justify-between rounded-lg bg-paper-deep px-3 py-2"
          >
            <span className="text-sm">毎月 {rule.dayOfMonth}日</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => run((pin) => api.removeBonusRule(rule.id, pin))}
              className="rounded-lg bg-card px-3 py-2 text-xs"
            >
              毎月{rule.dayOfMonth}日 を削除
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-ink-soft">31日を選ぶと、31日がない月はお休みになります。</p>
    </Section>
  );
}

function Toggle({
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className="flex w-full items-center gap-3 text-left disabled:opacity-50"
    >
      <span className="flex-1">
        <span className="block text-sm font-bold">{label}</span>
        {hint && <span className="block text-xs text-ink-soft">{hint}</span>}
      </span>
      <span className={`h-7 w-12 shrink-0 rounded-full p-1 transition ${value ? "bg-accent" : "bg-line"}`}>
        <span className={`block h-5 w-5 rounded-full bg-white transition ${value ? "translate-x-5" : ""}`} />
      </span>
    </button>
  );
}

// ── PIN ───────────────────────────────────────

function PinSection() {
  const { withPin } = usePin();
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const valid = /^\d{4,8}$/.test(next) && next === confirm;

  async function submit() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await withPin((pin) => api.changePin(next, pin));
      setMessage("PIN を変えました");
      setNext("");
      setConfirm("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="PIN の変更" hint="共有タブレットから親の操作をするときに使う番号です。">
      <div className="space-y-2">
        <input
          value={next}
          onChange={(event) => setNext(event.target.value.replace(/\D/g, "").slice(0, 8))}
          inputMode="numeric"
          placeholder="あたらしい PIN(4〜8桁)"
          aria-label="あたらしい PIN"
          className="input tracking-[0.3em]"
        />
        <input
          value={confirm}
          onChange={(event) => setConfirm(event.target.value.replace(/\D/g, "").slice(0, 8))}
          inputMode="numeric"
          placeholder="もう一度"
          aria-label="あたらしい PIN(確認)"
          className="input tracking-[0.3em]"
        />
      </div>

      {next && confirm && next !== confirm && (
        <p className="mt-2 text-sm text-red-700">2つの PIN が一致しません</p>
      )}
      {message && <p className="mt-2 text-sm font-bold">{message}</p>}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}

      <button
        type="button"
        disabled={!valid || busy}
        onClick={submit}
        className="mt-3 w-full rounded-xl bg-paper-deep py-3 font-bold disabled:opacity-40"
      >
        PIN を変える
      </button>
    </Section>
  );
}

// ── 端末 ──────────────────────────────────────

/** 端末の種類。何ができる端末なのかが、名前を見なくても分かるようにする */
const DEVICE_KINDS: Record<string, { label: string; icon: string; note: string }> = {
  shared: {
    label: "みんなで使う",
    icon: "🏠",
    note: "だれの台帳にも貼れる。親の操作には PIN が要る",
  },
  child: {
    label: "子ども専用",
    icon: "🧒",
    note: "その子の台帳しか開かない",
  },
  parent: {
    label: "おうちの人",
    icon: "🔑",
    note: "親の操作ができる",
  },
};

function DevicesSection() {
  const { data } = useBootstrap();
  const { withPin } = usePin();
  const [invite, setInvite] = useState<{ url: string; expiresAt: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /**
   * 端末の一覧は親の情報なので PIN が要る。
   * ただし、せっていを開いた瞬間にテンキーが出るのは唐突なので、
   * まずは PIN なしで試し、断られたら「見る」ボタンを出すだけにする。
   */
  const devices = useQuery({
    queryKey: ["devices"],
    queryFn: () => api.devices(),
    retry: false,
  });

  if (!data) return null;

  async function unlock() {
    setError(null);
    try {
      await withPin((pin) => api.devices(pin));
      await devices.refetch();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
    }
  }

  async function issue(kind: string, label: string, memberId?: string) {
    setError(null);
    setInvite(null);
    try {
      setInvite(await withPin((pin) => api.createInvite({ kind, label, memberId }, pin)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
    }
  }

  async function rename(deviceId: string, label: string) {
    setError(null);
    try {
      await withPin((pin) => api.updateDevice(deviceId, { label }, pin));
      await devices.refetch();
      setRenaming(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
    }
  }

  async function revoke(deviceId: string, label: string) {
    if (!confirm(`「${label}」を使えなくしますか?\nその端末は次に開いたときログインを求められます。`)) {
      return;
    }
    try {
      await withPin((pin) => api.revokeDevice(deviceId, pin));
      await devices.refetch();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
    }
  }

  const nameOf = (memberId: string | null) =>
    data.members.find((member) => member.id === memberId)?.name ?? "";

  return (
    <Section
      title="端末"
      hint="発行したリンクをその端末で開き、確認のボタンを押すと、以後ログインなしで使えます。開くだけでは登録されないので、LINE などで送っても大丈夫です。リンクは30分で切れ、1回登録すると無効になります。"
    >
      {devices.isError && (
        <button
          type="button"
          onClick={unlock}
          className="mb-4 w-full rounded-xl bg-paper-deep py-3 text-sm font-bold"
        >
          PIN を入れて、登録ずみの端末を見る
        </button>
      )}

      {devices.data && devices.data.length > 0 && (
        <ul className="mb-4 space-y-2">
          {devices.data.map((device) => {
            const kind = DEVICE_KINDS[device.kind];
            return (
              <li key={device.id} className="rounded-xl bg-paper-deep p-3">
                {renaming === device.id ? (
                  <DeviceEditor
                    label={device.label}
                    onCancel={() => setRenaming(null)}
                    onSave={(label) => rename(device.id, label)}
                  />
                ) : (
                  <>
                    <div className="flex items-center gap-3">
                      <span className="text-xl" aria-hidden>
                        {kind?.icon ?? "📱"}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold">{device.label}</p>
                        <p className="text-xs text-ink-soft">
                          {kind?.label ?? device.kind}
                          {device.memberId && ` ・ ${nameOf(device.memberId)}`}
                          {device.lastSeenAt && ` ・ さいご ${formatDate(device.lastSeenAt)}`}
                        </p>
                      </div>
                    </div>

                    {kind && <p className="mt-1 pl-8 text-xs text-ink-soft">{kind.note}</p>}

                    <div className="mt-2 flex gap-2 pl-8">
                      <button
                        type="button"
                        onClick={() => setRenaming(device.id)}
                        className="rounded-lg bg-card px-3 py-2 text-xs"
                      >
                        名前を変える
                      </button>
                      <button
                        type="button"
                        onClick={() => revoke(device.id, device.label)}
                        className="rounded-lg bg-card px-3 py-2 text-xs"
                      >
                        失効
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="space-y-2">
        <button
          type="button"
          onClick={() => issue("shared", "リビングのタブレット")}
          className="w-full rounded-xl bg-paper-deep py-3 text-sm font-bold"
        >
          共有タブレット用のリンクを発行
        </button>
        {data.members
          .filter((member) => member.role === "child")
          .map((child) => (
            <button
              key={child.id}
              type="button"
              onClick={() => issue("child", `${child.name}のスマホ`, child.id)}
              className="w-full rounded-xl bg-paper-deep py-3 text-sm font-bold"
            >
              {child.name}せんよう端末のリンクを発行
            </button>
          ))}
      </div>

      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}

      {invite && <InviteResult invite={invite} />}
    </Section>
  );
}

/**
 * 発行した招待リンクの渡し方。
 *
 * いちばん確実なのは QR コードを相手の端末のカメラで読むこと。
 * コピーも貼り付けも要らず、既定のブラウザで開くので、後述の問題も起きない。
 */
function InviteResult({ invite }: { invite: { url: string; expiresAt: number } }) {
  const [forMessaging, setForMessaging] = useState(true);
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(true);

  const url = withExternalBrowser(invite.url, forMessaging);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  return (
    <div className="mt-4 rounded-xl bg-paper-deep p-4">
      <p className="text-xs text-ink-soft">
        {new Date(invite.expiresAt).toLocaleTimeString("ja-JP")} まで有効・1回だけ使えます
      </p>

      {showQr && (
        <div className="mt-3 flex flex-col items-center">
          <QrCode value={url} />
          <p className="mt-2 text-xs text-ink-soft">
            渡したい端末のカメラで読み取ってください
          </p>
        </div>
      )}

      <p data-testid="invite-url" className="mt-3 break-all font-mono text-xs">
        {url}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard?.writeText(url);
            setCopied(true);
          }}
          className="rounded-lg bg-card px-4 py-2 text-sm"
        >
          {copied ? "コピーしました" : "コピー"}
        </button>

        {canShare && (
          <button
            type="button"
            onClick={() => {
              void navigator
                .share({ title: "おてつだいポイント", text: "この端末を登録してね", url })
                .catch(() => {
                  // 共有シートを閉じただけ。何もしない
                });
            }}
            className="rounded-lg bg-card px-4 py-2 text-sm"
          >
            LINE などで送る
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowQr((current) => !current)}
          className="rounded-lg bg-card px-4 py-2 text-sm"
        >
          {showQr ? "QR をかくす" : "QR を出す"}
        </button>
      </div>

      {/*
        説明文まで label に含めると、読み上げのときにチェックボックスの名前が
        段落まるごとになってしまう。名前は短く、理由は説明として結びつける。
      */}
      <div className="mt-3 flex items-start gap-2 text-xs">
        <input
          id="invite-for-messaging"
          type="checkbox"
          aria-describedby="invite-for-messaging-hint"
          checked={forMessaging}
          onChange={(event) => {
            setForMessaging(event.target.checked);
            setCopied(false);
          }}
          className="mt-0.5"
        />
        <div>
          <label htmlFor="invite-for-messaging" className="font-bold">
            LINE で送る用にする
          </label>
          <p id="invite-for-messaging-hint" className="mt-0.5 text-ink-soft">
            LINE のリンクは、そのままだとアプリ内ブラウザで開きます。そこで登録しても
            Safari や Chrome では未登録のままになるため、外部ブラウザで開くよう
            URL に印を付けます。QR やメールで渡すときは、付いていても害はありません。
          </p>
        </div>
      </div>
    </div>
  );
}

function DeviceEditor({
  label,
  onCancel,
  onSave,
}: {
  label: string;
  onCancel: () => void;
  onSave: (label: string) => void;
}) {
  const [value, setValue] = useState(label);

  return (
    <div>
      <input
        autoFocus
        value={value}
        onChange={(event) => setValue(event.target.value)}
        maxLength={40}
        aria-label="端末の名前"
        className="input"
      />
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={onCancel} className="flex-1 rounded-lg bg-card py-2 text-sm">
          やめる
        </button>
        <button
          type="button"
          disabled={!value.trim()}
          onClick={() => onSave(value.trim())}
          className="flex-1 rounded-lg bg-accent py-2 text-sm font-bold text-white disabled:opacity-40"
        >
          ほぞん
        </button>
      </div>
    </div>
  );
}

// ── お手伝いメニュー ──────────────────────────

const EMOJI_CHOICES = ["✨", "🧹", "🍽️", "🧺", "🛁", "🗑️", "👟", "🍚", "🧸", "🐕", "📚", "🚗"];

function ChoresSection() {
  const { data } = useBootstrap();
  const { withPin } = usePin();
  const refresh = useRefreshBootstrap();
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [newEmoji, setNewEmoji] = useState("✨");
  if (!data) return null;
  const chores = data.chores;

  async function save(choreId: string, patch: Parameters<typeof api.updateChore>[1]) {
    setError(null);
    try {
      await withPin((pin) => api.updateChore(choreId, patch, pin));
      await refresh();
      setEditing(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
    }
  }

  /**
   * 1つ上か下と入れ替える。送るのは入れ替えたあとの並び全体。
   * 隣だけを送らないのは、画面とサーバで「今どう並んでいるか」がずれないようにするため。
   */
  async function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= chores.length) return;
    const ids = chores.map((chore) => chore.id);
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];

    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await withPin((pin) => api.reorderChores(ids, pin));
      await refresh();
    } catch (cause) {
      // 並べている間に子が「そのほか」で1件足した、など。古い並びのまま振り直すと
      // 足された1件だけ番号が付かずに残るので、サーバは断ってくる。読み込み直して並べ直してもらう。
      if (cause instanceof ApiError && cause.status === 409) {
        await refresh();
        setNotice("メニューが変わっていたので、読み込み直しました。もう一度ならべてください。");
      } else {
        setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
      }
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const name = newName.trim();
    if (!name) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await api.addChore(name, newEmoji.trim() || undefined);
      await refresh();
      setNewName("");
      setNewEmoji("✨");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="お手伝いメニュー"
      hint="ならべた順に、子どもの台帳にもならびます。あたらしく足したものは一番上に来ます。子が「そのほか」で入力したものも、ここに載ります。"
    >
      <div className="mb-3 flex gap-2">
        <input
          className="input w-14 text-center"
          aria-label="絵文字"
          value={newEmoji}
          maxLength={8}
          onChange={(event) => setNewEmoji(event.target.value)}
        />
        <input
          className="input flex-1"
          aria-label="あたらしいお手伝いの名前"
          placeholder="あたらしいお手伝い"
          value={newName}
          maxLength={40}
          onChange={(event) => setNewName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void add();
          }}
        />
        <button
          type="button"
          aria-label="お手伝いを追加"
          disabled={busy || newName.trim() === ""}
          onClick={add}
          className="rounded-lg bg-accent px-3 py-2 text-xs font-bold text-white disabled:opacity-40"
        >
          追加
        </button>
      </div>

      <ul className="space-y-1">
        {chores.map((chore, index) =>
          editing === chore.id ? (
            <li key={chore.id}>
              <ChoreEditor chore={chore} onCancel={() => setEditing(null)} onSave={save} />
            </li>
          ) : (
            <li key={chore.id} className="flex items-center gap-1">
              {/* 同じ行に ↑ ↓ も並ぶので、どれも名前で始まる。押すと何が起きるかを名前に含めておく */}
              <button
                type="button"
                aria-label={`${chore.name} を編集`}
                onClick={() => setEditing(chore.id)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-paper-deep"
              >
                <span className="text-lg">{chore.emoji ?? "✨"}</span>
                <span className="flex-1 truncate">{chore.name}</span>
                {chore.defaultCount > 1 && (
                  <span className="rounded-full bg-paper-deep px-2 py-0.5 text-xs">
                    めやす {chore.defaultCount}まい
                  </span>
                )}
                <span className="text-xs text-ink-soft">{chore.useCount}回</span>
              </button>
              <button
                type="button"
                aria-label={`${chore.name} を上へ`}
                disabled={busy || index === 0}
                onClick={() => move(index, -1)}
                className="rounded-lg border border-line px-2 py-1 text-xs text-ink-soft disabled:opacity-30"
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={`${chore.name} を下へ`}
                disabled={busy || index === chores.length - 1}
                onClick={() => move(index, 1)}
                className="rounded-lg border border-line px-2 py-1 text-xs text-ink-soft disabled:opacity-30"
              >
                ↓
              </button>
            </li>
          ),
        )}
      </ul>

      {notice && <p className="mt-3 text-sm text-ink-soft">{notice}</p>}
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
    </Section>
  );
}

function ChoreEditor({
  chore,
  onCancel,
  onSave,
}: {
  chore: Chore;
  onCancel: () => void;
  onSave: (choreId: string, patch: { name?: string; emoji?: string; defaultCount?: number; archived?: boolean }) => void;
}) {
  const [name, setName] = useState(chore.name);
  const [emoji, setEmoji] = useState(chore.emoji ?? "✨");
  const [count, setCount] = useState(chore.defaultCount);

  return (
    <div className="rounded-xl bg-paper-deep p-3">
      <div className="mb-2 flex flex-wrap gap-1">
        {EMOJI_CHOICES.map((candidate) => (
          <button
            key={candidate}
            type="button"
            aria-label={`絵文字 ${candidate}`}
            aria-pressed={emoji === candidate}
            onClick={() => setEmoji(candidate)}
            className={`h-9 w-9 rounded-lg text-lg ${
              emoji === candidate ? "bg-accent/20 ring-2 ring-accent" : "bg-card"
            }`}
          >
            {candidate}
          </button>
        ))}
      </div>

      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={40}
        aria-label="お手伝いの名前"
        className="input"
      />

      <div className="mt-2 flex items-center gap-3">
        <span className="text-sm">めやす枚数</span>
        <button
          type="button"
          aria-label="めやす枚数をへらす"
          onClick={() => setCount((current) => Math.max(1, current - 1))}
          className="h-9 w-9 rounded-lg bg-card font-bold"
        >
          −
        </button>
        <span className="w-6 text-center font-bold">{count}</span>
        <button
          type="button"
          aria-label="めやす枚数をふやす"
          onClick={() => setCount((current) => Math.min(50, current + 1))}
          className="h-9 w-9 rounded-lg bg-card font-bold"
        >
          ＋
        </button>
      </div>

      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onCancel} className="flex-1 rounded-lg bg-card py-2 text-sm">
          やめる
        </button>
        <button
          type="button"
          onClick={() => onSave(chore.id, { archived: true })}
          className="rounded-lg bg-card px-3 py-2 text-sm"
        >
          しまう
        </button>
        <button
          type="button"
          disabled={!name.trim()}
          onClick={() => onSave(chore.id, { name: name.trim(), emoji, defaultCount: count })}
          className="flex-1 rounded-lg bg-accent py-2 text-sm font-bold text-white disabled:opacity-40"
        >
          ほぞん
        </button>
      </div>

      <p className="mt-2 text-xs text-ink-soft">
        「しまう」とメニューから消えますが、これまでの記録は残ります。
      </p>
    </div>
  );
}

// ── 特別メニュー ───────────────────────────

const SEASONAL_STATUS_LABEL: Record<SeasonalMenu["status"], string> = {
  active: "いま出ています",
  upcoming: "これから",
  ended: "おわりました",
};

/** 'YYYY-MM-DD' → '12/31'。家庭のローカル日付なので、Date を通さずそのまま切り出す */
function formatDayKey(key: string): string {
  return `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
}

/**
 * 特別メニュー(期間限定のメニュー)。
 *
 * 大掃除のように、決まった期間だけ出すメニュー。名前は自由に付けられる。
 * 家族で「これは何まい」と話し合いながら決める使い方を想定しているので、
 * 枚数は一覧の上で − ＋ を押すだけで変えられるようにしてある(編集画面を開かせない)。
 *
 * 期間中は、子どもの台帳でいつものお手伝いより上に出る。
 */
function SeasonalSection() {
  const { data } = useBootstrap();
  const { withPin } = usePin();
  const refresh = useRefreshBootstrap();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["seasonal-menus"],
    queryFn: () => api.seasonalMenus(),
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const today = query.data?.today ?? data?.bonusToday?.dayKey ?? "";
  const [title, setTitle] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  // はじまりの日は、何も選ばなければ今日から
  const startValue = startsOn || today;

  const menus = query.data?.menus ?? [];

  /**
   * 変更系はどれも、変えたあとのメニューを返してくる。それをそのまま一覧へ書き戻す。
   * 取り直しを待つあいだ古い枚数が一瞬見える、を避けるため(話し合いながら何度も押す所なので)。
   * 子どもの台帳に出るぶんは bootstrap に載っているので、そちらは取り直す。
   */
  async function run(action: (pin?: string) => Promise<SeasonalMenu>, removed = false) {
    setError(null);
    setBusy(true);
    try {
      const menu = await withPin(action);
      queryClient.setQueryData<{ today: string; menus: SeasonalMenu[] }>(
        ["seasonal-menus"],
        (prev) => {
          if (!prev) return prev;
          const exists = prev.menus.some((item) => item.id === menu.id);
          const next = removed
            ? prev.menus.filter((item) => item.id !== menu.id)
            : exists
              ? prev.menus.map((item) => (item.id === menu.id ? menu : item))
              : [...prev.menus, menu];
          return { ...prev, menus: next };
        },
      );
      // 新しく作ったときは、状態順(いま → これから → おわり)に並べ直してもらう
      await Promise.all([refresh(), query.refetch()]);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const canCreate = title.trim() !== "" && startValue !== "" && endsOn !== "" && startValue <= endsOn;

  async function create() {
    if (!canCreate) return;
    const ok = await run((pin) =>
      api.createSeasonalMenu({ title: title.trim(), startsOn: startValue, endsOn }, pin),
    );
    if (ok) {
      setTitle("");
      setStartsOn("");
      setEndsOn("");
    }
  }

  return (
    <Section
      title="特別メニュー"
      hint="大そうじや夏休みなど、期間をきめて出すメニューです。期間中は、子どもの台帳で いつものお手伝いより上に出ます。えらぶと、きめた枚数がそのまま貼られます。"
    >
      <ul className="space-y-3">
        {menus.map((menu) => (
          <li key={menu.id}>
            <SeasonalMenuCard menu={menu} busy={busy} run={run} />
          </li>
        ))}
      </ul>

      <div className={`rounded-xl bg-paper-deep p-3 ${menus.length > 0 ? "mt-4" : ""}`}>
        <p className="text-sm font-bold">あたらしいメニューをつくる</p>
        <input
          className="input mt-2"
          aria-label="あたらしいメニューの名前"
          placeholder="れい: ねんまつ ピカピカ大さくせん"
          value={title}
          maxLength={30}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <input
            type="date"
            className="input w-auto flex-1"
            aria-label="はじまりの日"
            value={startValue}
            onChange={(event) => setStartsOn(event.target.value)}
          />
          <span>から</span>
          <input
            type="date"
            className="input w-auto flex-1"
            aria-label="おわりの日"
            value={endsOn}
            min={startValue || undefined}
            onChange={(event) => setEndsOn(event.target.value)}
          />
          <span>まで</span>
        </div>
        {startValue !== "" && endsOn !== "" && startValue > endsOn && (
          <p className="mt-2 text-xs text-red-700">おわりの日は、はじまりの日より後にしてください。</p>
        )}
        <button
          type="button"
          disabled={busy || !canCreate}
          onClick={create}
          className="mt-3 w-full rounded-lg bg-accent py-2 text-sm font-bold text-white disabled:opacity-40"
        >
          メニューをつくる
        </button>
      </div>

      {query.isError && (
        <button
          type="button"
          onClick={() => void withPin((pin) => api.seasonalMenus(pin)).then(() => query.refetch())}
          className="mt-3 w-full rounded-xl bg-paper-deep py-3 text-sm"
        >
          特別メニューを読み込む
        </button>
      )}
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
    </Section>
  );
}

type SeasonalRun = (action: (pin?: string) => Promise<SeasonalMenu>, removed?: boolean) => Promise<boolean>;

function SeasonalMenuCard({
  menu,
  busy,
  run,
}: {
  menu: SeasonalMenu;
  busy: boolean;
  run: SeasonalRun;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(menu.title);
  const [startsOn, setStartsOn] = useState(menu.startsOn);
  const [endsOn, setEndsOn] = useState(menu.endsOn);
  const [newName, setNewName] = useState("");
  const [newEmoji, setNewEmoji] = useState("✨");
  const [newPoints, setNewPoints] = useState(1);

  const canSave = title.trim() !== "" && startsOn !== "" && endsOn !== "" && startsOn <= endsOn;

  async function addItem() {
    const name = newName.trim();
    if (!name) return;
    const ok = await run((pin) =>
      api.addSeasonalItem(
        menu.id,
        { name, emoji: newEmoji.trim() || undefined, points: newPoints },
        pin,
      ),
    );
    if (ok) {
      setNewName("");
      setNewEmoji("✨");
      setNewPoints(1);
    }
  }

  return (
    <div className="rounded-xl border border-line p-3">
      {editing ? (
        <div>
          <input
            className="input"
            aria-label="メニューの名前"
            value={title}
            maxLength={30}
            onChange={(event) => setTitle(event.target.value)}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <input
              type="date"
              className="input w-auto flex-1"
              aria-label={`${menu.title} のはじまりの日`}
              value={startsOn}
              onChange={(event) => setStartsOn(event.target.value)}
            />
            <span>から</span>
            <input
              type="date"
              className="input w-auto flex-1"
              aria-label={`${menu.title} のおわりの日`}
              value={endsOn}
              min={startsOn || undefined}
              onChange={(event) => setEndsOn(event.target.value)}
            />
            <span>まで</span>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => {
                setTitle(menu.title);
                setStartsOn(menu.startsOn);
                setEndsOn(menu.endsOn);
                setEditing(false);
              }}
              className="flex-1 rounded-lg bg-paper-deep py-2 text-sm"
            >
              やめる
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const confirmed = confirm(
                  `「${menu.title}」をしまいますか?\n\n` +
                    "子どもの台帳から消えます。これまでに貼ったシールと記録は残ります。",
                );
                if (!confirmed) return;
                await run((pin) => api.updateSeasonalMenu(menu.id, { archived: true }, pin), true);
              }}
              className="rounded-lg bg-paper-deep px-3 py-2 text-sm disabled:opacity-40"
            >
              しまう
            </button>
            <button
              type="button"
              disabled={busy || !canSave}
              onClick={async () => {
                const ok = await run((pin) =>
                  api.updateSeasonalMenu(menu.id, { title: title.trim(), startsOn, endsOn }, pin),
                );
                if (ok) setEditing(false);
              }}
              className="flex-1 rounded-lg bg-accent py-2 text-sm font-bold text-white disabled:opacity-40"
            >
              ほぞん
            </button>
          </div>
          <p className="mt-2 text-xs text-ink-soft">
            おわったメニューも、期間を変えればまた使えます。
          </p>
        </div>
      ) : (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold">{menu.title}</p>
            <p className="mt-0.5 text-xs text-ink-soft">
              {formatDayKey(menu.startsOn)} から {formatDayKey(menu.endsOn)} まで
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${
              menu.status === "active" ? "bg-gold font-bold text-white" : "bg-paper-deep text-ink-soft"
            }`}
          >
            {SEASONAL_STATUS_LABEL[menu.status]}
          </span>
          <button
            type="button"
            aria-label={`${menu.title} を変える`}
            onClick={() => setEditing(true)}
            className="shrink-0 rounded-lg border border-line px-2 py-1 text-xs text-ink-soft"
          >
            変える
          </button>
        </div>
      )}

      <ul className="mt-3 space-y-1">
        {menu.items.map((item) => (
          <li key={item.id}>
            <SeasonalItemRow item={item} busy={busy} run={run} />
          </li>
        ))}
      </ul>
      {menu.items.length === 0 && (
        <p className="text-xs text-ink-soft">
          まだ空です。お手伝いを足すと、期間中の台帳に出ます。
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          className="input w-14 text-center"
          aria-label={`${menu.title} に足すお手伝いの絵文字`}
          value={newEmoji}
          maxLength={8}
          onChange={(event) => setNewEmoji(event.target.value)}
        />
        <input
          className="input min-w-0 flex-1"
          aria-label={`${menu.title} に足すお手伝いの名前`}
          placeholder="足すお手伝い(れい: まどふき)"
          value={newName}
          maxLength={40}
          onChange={(event) => setNewName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void addItem();
          }}
        />
        <PointsStepper
          label={`${menu.title} に足すお手伝いの枚数`}
          value={newPoints}
          disabled={busy}
          onChange={setNewPoints}
        />
        <button
          type="button"
          aria-label={`${menu.title} にお手伝いを追加`}
          disabled={busy || newName.trim() === ""}
          onClick={addItem}
          className="rounded-lg bg-accent px-3 py-2 text-xs font-bold text-white disabled:opacity-40"
        >
          追加
        </button>
      </div>
    </div>
  );
}

function SeasonalItemRow({
  item,
  busy,
  run,
}: {
  item: SeasonalItem;
  busy: boolean;
  run: SeasonalRun;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-paper-deep px-2 py-1.5">
      <span className="text-lg">{item.emoji ?? "✨"}</span>
      <span className="min-w-0 flex-1 truncate text-sm">{item.name}</span>
      {/* 話し合いながら変える所。押すたびにその場で保存する */}
      <PointsStepper
        label={`${item.name} の枚数`}
        value={item.points}
        disabled={busy}
        onChange={(points) => void run((pin) => api.updateSeasonalItem(item.id, { points }, pin))}
      />
      <button
        type="button"
        aria-label={`${item.name} をはずす`}
        disabled={busy}
        onClick={() => void run((pin) => api.updateSeasonalItem(item.id, { archived: true }, pin))}
        className="rounded-lg bg-card px-2 py-1 text-xs text-ink-soft disabled:opacity-40"
      >
        はずす
      </button>
    </div>
  );
}

/** 枚数の − ＋。1〜50 まい */
function PointsStepper({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1" role="group" aria-label={label}>
      <button
        type="button"
        aria-label={`${label}をへらす`}
        disabled={disabled || value <= 1}
        onClick={() => onChange(value - 1)}
        className="h-8 w-8 rounded-lg bg-card font-bold disabled:opacity-30"
      >
        −
      </button>
      <span className="w-12 text-center text-sm font-bold">{value}まい</span>
      <button
        type="button"
        aria-label={`${label}をふやす`}
        disabled={disabled || value >= 50}
        onClick={() => onChange(value + 1)}
        className="h-8 w-8 rounded-lg bg-card font-bold disabled:opacity-30"
      >
        ＋
      </button>
    </div>
  );
}

// ── データ ────────────────────────────────────

function DataSection() {
  const { withPin } = usePin();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const data = await withPin((pin) => api.exportData(pin));
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "otetsudai-point.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "うまくいきませんでした");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="データの持ち出し"
      hint="台帳・シール・交換の記録をすべて JSON で書き出します。"
    >
      <button
        type="button"
        onClick={download}
        disabled={busy}
        className="w-full rounded-xl bg-paper-deep py-3 text-sm font-bold disabled:opacity-40"
      >
        書き出す
      </button>
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
    </Section>
  );
}

function formatDate(epochMs: number): string {
  return new Date(epochMs).toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" });
}
