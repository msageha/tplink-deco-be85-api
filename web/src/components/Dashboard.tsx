import type { ReactNode } from "react";

import { type DashboardSummary, type DecoNode, getDashboard, getHealth } from "@/api/generated";
import { Details } from "@/components/Details";
import { HistoryPanel } from "@/components/HistoryPanel";
import { LoadView } from "@/components/LoadView";
import { Online } from "@/components/Online";
import { RefreshStatus } from "@/components/RefreshStatus";
import { SpeedTestCard } from "@/components/SpeedTestCard";
import { formatUsage } from "@/lib/format";
import { AUTO_REFRESH_INTERVAL_MS, useLoad } from "@/lib/useLoad";

// 使用率の状態を変える境目 (0〜1 の比率)。バーの色と、その下の言葉の両方に使う。
const BUSY_RATIO = 0.8;
const WARN_RATIO = 0.6;

const BASE = `${import.meta.env.BASE_URL.replace(/\/$/u, "")}/`;

const ROLE_LABELS: Record<string, string> = {
  master: "親機 (インターネットにつながる Deco)",
  slave: "子機 (親機の電波を中継する Deco)",
};

async function loadDashboard(signal: AbortSignal) {
  const [health, summary] = await Promise.all([getHealth({ signal }), getDashboard({ signal })]);
  return { health, summary };
}

/** 使用率を、色だけに頼らず言葉でも伝える */
function usageWords(ratio: number): string {
  if (ratio >= BUSY_RATIO) {
    return "混み合っています";
  }
  return ratio >= WARN_RATIO ? "やや混んでいます" : "余裕があります";
}

function UsageMeter({
  label,
  hint,
  ratio,
}: {
  label: string;
  hint: string;
  ratio: number | null | undefined;
}) {
  const known = ratio !== null && ratio !== undefined;
  return (
    <div className="card">
      <p className="font-semibold">{label}</p>
      <p className="muted text-sm">{hint}</p>
      <p className="mt-2 font-bold text-3xl tabular-nums">{formatUsage(ratio)}</p>
      {/* low / high を越えると、ブラウザがバーの色を黄・赤に変える。値が無いときは 0% と伝えないよう出さない */}
      {known ? (
        <>
          <meter
            aria-label={label}
            className="usage-meter mt-2"
            high={BUSY_RATIO}
            low={WARN_RATIO}
            max={1}
            min={0}
            optimum={0}
            value={ratio}
          />
          <p className="mt-1 text-sm">{usageWords(ratio)}</p>
        </>
      ) : (
        <p className="muted mt-1 text-sm">ルーターが値を返しませんでした</p>
      )}
    </div>
  );
}

function Summary({
  label,
  value,
  unit,
  children,
}: {
  label: string;
  value: ReactNode;
  unit: string;
  children: ReactNode;
}) {
  return (
    <>
      <p className="font-semibold">{label}</p>
      <p className="mt-2 font-bold text-3xl tabular-nums">
        {value}
        <span className="muted font-normal text-base"> {unit}</span>
      </p>
      {children}
    </>
  );
}

function DecoCard({ deco }: { deco: DecoNode }) {
  const role = deco.role ?? "";
  return (
    <li className="card space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-bold text-lg">
            {deco.nickname ?? deco.mac ?? "名前の無い Deco"}
          </p>
          <p className="muted text-sm">{ROLE_LABELS[role] ?? role}</p>
        </div>
        <Online online={deco.online} />
      </div>
      <Details summary="詳しい情報">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="muted">機種</dt>
          <dd>{deco.device_model ?? "-"}</dd>
          <dt className="muted">IP アドレス</dt>
          <dd className="tabular-nums">{deco.device_ip ?? "-"}</dd>
          <dt className="muted">MAC アドレス</dt>
          <dd className="break-all font-mono">{deco.mac ?? "-"}</dd>
          <dt className="muted">ソフトウェア (ファームウェア)</dt>
          <dd>{deco.software_ver ?? "-"}</dd>
        </dl>
      </Details>
    </li>
  );
}

// 全体の状態ごとの見た目と文言。正常 (ok)・注意 (warn: インターネットにはつながるが、オンラインと分からない Deco がある)・
// 異常 (error: インターネットにつながらない) の 3 つを、色・印・言葉のすべてで区別する。
const STATUS_VIEWS = {
  ok: {
    card: "",
    icon: "bg-emerald-600",
    mark: "✓",
    title: "インターネットにつながっています",
    message: "すべての Deco が正常に動いています。",
  },
  warn: {
    card: "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950",
    icon: "bg-amber-600",
    mark: "!",
    title: "インターネットにつながっています",
    message:
      "ただし、オフラインか、状態の分からない Deco があります。下の一覧で確かめ、電源が入っているか見てください。",
  },
  error: {
    card: "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950",
    icon: "bg-red-600",
    mark: "!",
    title: "インターネットにつながっていません",
    message:
      "モデムや回線のケーブル、プロバイダの障害情報を確かめてください。直らないときは「メンテナンス」から Deco を再起動してみてください。",
  },
} as const;

/** インターネットの接続状態。つながっていないときは、確かめることを示す */
function InternetStatus({
  summary,
  host,
  allDecosOnline,
}: {
  summary: DashboardSummary;
  host: string;
  allDecosOnline: boolean;
}) {
  let status: keyof typeof STATUS_VIEWS = "error";
  if (summary.internet_online) {
    status = allDecosOnline ? "ok" : "warn";
  }
  const view = STATUS_VIEWS[status];
  return (
    <section aria-label="インターネット" className={`card space-y-3 ${view.card}`}>
      <div className="flex items-center gap-4">
        <span
          aria-hidden="true"
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full font-bold text-2xl text-white ${view.icon}`}
        >
          {view.mark}
        </span>
        <div className="min-w-0">
          <p className="heading font-bold text-lg sm:text-xl">{view.title}</p>
          <p className="muted">{view.message}</p>
        </div>
      </div>
      <Details summary="詳しい情報">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="muted">外部 IP アドレス</dt>
          <dd className="break-all tabular-nums">{summary.wan_ipv4 ?? "-"}</dd>
          <dt className="muted">接続方式</dt>
          <dd>{summary.connection_type?.toUpperCase() ?? "-"}</dd>
          <dt className="muted">ルーターのアドレス</dt>
          <dd className="break-all">{host}</dd>
        </dl>
      </Details>
    </section>
  );
}

export function Dashboard() {
  const { state, reload } = useLoad(loadDashboard, {
    refreshIntervalMs: AUTO_REFRESH_INTERVAL_MS,
  });
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <RefreshStatus autoRefresh={true} onRefresh={reload} states={[state]} />
      </div>
      <LoadView onRetry={reload} state={state}>
        {({ health, summary }) => {
          const onlineDecos = summary.decos.filter((deco) => deco.online === true).length;
          const allDecosOnline = onlineDecos === summary.deco_count;
          return (
            <div className="space-y-4">
              <InternetStatus
                allDecosOnline={allDecosOnline}
                host={String(health["host"] ?? "-")}
                summary={summary}
              />
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="card">
                  <Summary
                    label="オンラインの Deco"
                    unit={`/ ${summary.deco_count} 台`}
                    value={onlineDecos}
                  >
                    <p className="muted text-sm">Wi-Fi ルーター本体の台数</p>
                  </Summary>
                </div>
                <a className="card block hover:border-sky-500" href={`${BASE}clients/`}>
                  <Summary label="つながっている機器" unit="台" value={summary.online_clients}>
                    <p className="font-semibold text-sky-800 text-sm dark:text-sky-300">
                      機器の一覧を見る →
                    </p>
                  </Summary>
                </a>
                <UsageMeter hint="ルーターの処理の混み具合" label="CPU" ratio={summary.cpu_usage} />
                <UsageMeter
                  hint="ルーターの作業領域の使用量"
                  label="メモリ"
                  ratio={summary.mem_usage}
                />
              </div>
              <section aria-label="Deco の一覧">
                <h2 className="card-title mb-2">Deco (Wi-Fi ルーター)</h2>
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {summary.decos.map((deco) => (
                    <DecoCard deco={deco} key={deco.mac ?? deco.device_ip ?? deco.nickname} />
                  ))}
                </ul>
              </section>
            </div>
          );
        }}
      </LoadView>
      {/* 回線の速さはダッシュボードと別の API で読む。ダッシュボードが読めないときも測れるよう、外に置く */}
      <SpeedTestCard />
      {/* 推移は Deco ではなく記録先 (Prometheus) から読むので、ダッシュボードが読めないときも出す */}
      <HistoryPanel />
    </div>
  );
}
