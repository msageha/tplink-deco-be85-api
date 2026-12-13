import { ProblemText } from "@/components/ProblemText";
import { AUTO_REFRESH_INTERVAL_MS, type LoadState } from "@/lib/useLoad";

const MS_PER_MINUTE = 60_000;

/** 表示している値の時点・読み直しの最中か・直前の読み直しの失敗と、手動の「更新」ボタン */
export function RefreshStatus({
  states,
  autoRefresh,
  onRefresh,
}: {
  states: LoadState<unknown>[];
  /** useLoad の refreshIntervalMs で自動更新しているか (ボタンの説明に出す) */
  autoRefresh: boolean;
  onRefresh: () => void;
}) {
  const loaded = states.flatMap((state) => (state.status === "ok" ? [state] : []));
  const refreshing = loaded.some((state) => state.refreshing);
  const loading = refreshing || states.some((state) => state.status === "loading");
  const oldest = loaded.reduce<Date | null>(
    (earliest, state) =>
      earliest === null || state.updatedAt < earliest ? state.updatedAt : earliest,
    null,
  );
  const refreshError = loaded.find((state) => state.refreshError !== null)?.refreshError ?? null;
  const interval = `${AUTO_REFRESH_INTERVAL_MS / MS_PER_MINUTE} 分`;

  return (
    <div className="flex flex-wrap items-center gap-3">
      {oldest === null ? null : (
        <span className="muted text-sm">
          {refreshing
            ? "更新しています…"
            : `最終更新 ${oldest.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}`}
          {autoRefresh && !refreshing ? <span>（{interval}ごとに自動更新）</span> : null}
        </span>
      )}
      {refreshError === null ? null : (
        <div className="basis-full text-amber-900 text-sm dark:text-amber-200" role="alert">
          最新の状態を読み込めませんでした。表示は前回の内容です。
          <ProblemText problem={refreshError} />
        </div>
      )}
      {/* 読み込みの最中は押させない (中断してもルーター側の処理は止まらず、ログのようにルーターに処理をさせる読み取りが重なるため) */}
      <button
        className="button"
        disabled={loading}
        onClick={onRefresh}
        title={autoRefresh ? `開いている間は ${interval}ごとに自動で更新します` : undefined}
        type="button"
      >
        再読み込み
      </button>
    </div>
  );
}
