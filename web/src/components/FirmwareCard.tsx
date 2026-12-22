import { useEffect, useRef, useState } from "react";

import {
  type FirmwareStatus,
  getSystemFirmware,
  postLuciCloudFirmwareDownload,
  postLuciCloudFirmwareStatusRead,
  postLuciCloudFirmwareStatusUpgrade,
} from "@/api/generated";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { type Column, DataList } from "@/components/DataList";
import { ProblemText } from "@/components/ProblemText";
import { describeProblem, isOutcomeUnknown, type Problem } from "@/lib/errors";
import { isRecord } from "@/lib/record";
import { wait } from "@/lib/wait";

const FULL_PROGRESS = 100;
// ダウンロードの進み具合を読む間隔と、終わらないとみなすまでの時間。ルーターは処理の合間にも
// fail や preparing を返すことがあるので、続けて返したときだけ失敗とみなす。
const POLL_INTERVAL_MS = 3000;
const DOWNLOAD_GIVE_UP_MS = 600_000;
const FAILED_READS_TO_GIVE_UP = 5;
const SECONDS_PER_MINUTE = 60;

const FIRMWARE_TITLE: Column<FirmwareStatus> = {
  label: "機種",
  render: (node) => node.device_model ?? "-",
};
const FIRMWARE_BADGE: Column<FirmwareStatus> = {
  label: "更新",
  render: (node) => {
    if (node.need_to_upgrade === null || node.need_to_upgrade === undefined) {
      return <span className="badge badge-off">不明</span>;
    }
    return node.need_to_upgrade ? (
      <span className="badge badge-warn">新しい版があります</span>
    ) : (
      <span className="badge badge-ok">最新です</span>
    );
  },
};
const FIRMWARE_COLUMNS: Column<FirmwareStatus>[] = [
  { label: "現在", render: (node) => node.software_ver ?? "-" },
  { label: "新しい版", render: (node) => node.new_version ?? "-" },
  {
    label: "MAC",
    render: (node) => <span className="font-mono text-sm">{node.mac ?? "-"}</span>,
  },
];

type FirmwareCheck =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; problem: Problem }
  | { status: "ok"; data: FirmwareStatus[] };

/** 更新の実行の進み具合 */
type Upgrade =
  | { status: "idle" }
  | { status: "confirming" }
  | { status: "downloading"; progress: number | null }
  | { status: "upgrading" }
  /** seconds は、ルーターが知らせた更新と再起動にかかる時間 */
  | { status: "started"; seconds: number | null }
  /** mayHaveStarted は、ルーターが更新を受け付けたか分からない失敗 (始まったかもしれない) */
  | { status: "failed"; problem: Problem; mayHaveStarted: boolean };

/** `firmware_status/read` の応答。進み具合 (0〜100) か、失敗を表す状態 (null) */
function downloadProgress(result: unknown): number | null {
  const status = isRecord(result) ? result["status"] : undefined;
  const progress = isRecord(result) ? result["download_progress"] : undefined;
  const failing = status === "fail" || status === "preparing" || typeof status !== "string";
  return failing || typeof progress !== "number" ? null : progress;
}

/** ダウンロードが終わるまで待つ。進み具合を onProgress に渡す */
async function waitForDownload(onProgress: (progress: number) => void, signal: AbortSignal) {
  const deadline = Date.now() + DOWNLOAD_GIVE_UP_MS;
  let failedReads = 0;
  while (Date.now() < deadline) {
    // 前の結果を見て次に読むかを決めるので、順に待って読む。
    // biome-ignore lint/performance/noAwaitInLoops: 上のとおり、読み直しを並べて送らない
    await wait(POLL_INTERVAL_MS, signal);
    const progress = downloadProgress(await postLuciCloudFirmwareStatusRead({}, { signal }));
    failedReads = progress === null ? failedReads + 1 : 0;
    if (failedReads >= FAILED_READS_TO_GIVE_UP) {
      throw new Error("firmware download failed");
    }
    if (progress !== null) {
      onProgress(progress);
      if (progress >= FULL_PROGRESS) {
        return;
      }
    }
  }
  throw new Error("firmware download did not finish within 10 minutes");
}

function upgradeSeconds(result: unknown): number | null {
  if (!isRecord(result)) {
    return null;
  }
  const { upgrade_time: upgrade, reboot_time: reboot } = result;
  return typeof upgrade === "number" && typeof reboot === "number" ? upgrade + reboot : null;
}

/**
 * ダウンロードしてから更新し、進み具合を onChange に渡す。失敗も onChange に渡し、拒否される Promise は返さない。
 * 明示的に拒まれた失敗 (4xx・ルーターの error_code) は始まらなかったことを表す。結果が分からない失敗
 * (応答が届かない・中継の失敗など) では始まったかもしれないので、ダウンロードは進み具合を読みに行き、
 * 更新は送り直さずに知らせる。
 */
async function downloadAndUpgrade(onChange: (upgrade: Upgrade) => void, signal: AbortSignal) {
  onChange({ status: "downloading", progress: null });
  try {
    await postLuciCloudFirmwareDownload({}, { signal }).catch((error: unknown) => {
      if (!isOutcomeUnknown(error) || signal.aborted) {
        throw error;
      }
    });
    await waitForDownload((progress) => onChange({ status: "downloading", progress }), signal);
  } catch (error) {
    if (!signal.aborted) {
      onChange({ status: "failed", problem: describeProblem(error), mayHaveStarted: false });
    }
    return;
  }
  onChange({ status: "upgrading" });
  try {
    const result = await postLuciCloudFirmwareStatusUpgrade({ confirm: true }, { signal });
    onChange({ status: "started", seconds: upgradeSeconds(result) });
  } catch (error) {
    if (!signal.aborted) {
      const problem = describeProblem(error);
      onChange({ status: "failed", problem, mayHaveStarted: isOutcomeUnknown(error) });
    }
  }
}

function UpgradeStatus({ upgrade }: { upgrade: Upgrade }) {
  switch (upgrade.status) {
    case "downloading":
      return (
        <div aria-live="polite" className="space-y-1 text-sm">
          <p>新しいソフトウェアをダウンロードしています… (まだインターネットは使えます)</p>
          <progress
            aria-label="ダウンロードの進み具合"
            className="w-full"
            max={FULL_PROGRESS}
            value={upgrade.progress ?? undefined}
          />
        </div>
      );
    case "upgrading":
      return <p aria-live="polite">更新を始めています…</p>;
    case "started":
      return (
        <p
          className="rounded-lg bg-emerald-50 p-3 text-emerald-900 text-sm dark:bg-emerald-950 dark:text-emerald-200"
          role="status"
        >
          更新を始めました。
          {upgrade.seconds === null
            ? "数分の間"
            : `${Math.ceil(upgrade.seconds / SECONDS_PER_MINUTE)} 分ほどの間`}
          、インターネットが使えなくなります。終わったら「更新があるか確認する」で、新しい版になったかを確かめてください
          (同じ更新を重ねて送らないよう、この画面を開き直すまで更新のボタンは出しません)。
        </p>
      );
    case "failed":
      return (
        <div className="text-red-800 text-sm dark:text-red-200" role="alert">
          <p className="font-semibold">
            {upgrade.mayHaveStarted
              ? "更新が始まったか確かめられませんでした。数分待ってから「更新があるか確認する」で確かめてください。"
              : "更新できませんでした。"}
          </p>
          <ProblemText problem={upgrade.problem} />
        </div>
      );
    default:
      return null;
  }
}

/** ソフトウェアの更新の確認と実行 (ダウンロード → 更新)。更新中は数分ネットワークが止まる */
export function FirmwareCard() {
  const [check, setCheck] = useState<FirmwareCheck>({ status: "idle" });
  const [upgrade, setUpgrade] = useState<Upgrade>({ status: "idle" });
  // ページを離れたら、進み具合の読み取りをやめる (ルーター側の処理は止めない)。
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const running = upgrade.status === "downloading" || upgrade.status === "upgrading";
  // ダウンロードを待って更新を送るのはこの画面なので、その間に画面を離れようとしたら止める
  // (離れると、ダウンロードが終わっても更新は送られない)。
  useEffect(() => {
    if (!running) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);
  // 更新が始まった (始まったかもしれない) 後は、画面を開き直すまで更新を送らせない (run を参照)。
  const startedOrUnknown =
    upgrade.status === "started" || (upgrade.status === "failed" && upgrade.mayHaveStarted);
  const upgradable =
    check.status === "ok" &&
    !startedOrUnknown &&
    check.data.some((node) => node.need_to_upgrade === true);

  // TP-Link cloud への問い合わせに数秒かかるので、開いたときには呼ばず、ボタンで確かめる。
  function run() {
    setCheck({ status: "loading" });
    // 更新が始まった (始まったかもしれない) 後は、確認し直しても更新を送れる状態に戻さない。確認の結果が
    // 更新の前の版と「新しい版があります」を返しても、同じ更新を重ねて送らないため (送り直すには画面を開き直す)。
    setUpgrade((previous) =>
      previous.status === "started" || (previous.status === "failed" && previous.mayHaveStarted)
        ? previous
        : { status: "idle" },
    );
    getSystemFirmware().then(
      (data) => setCheck({ status: "ok", data }),
      (error: unknown) => setCheck({ status: "error", problem: describeProblem(error) }),
    );
  }

  function start() {
    const current = new AbortController();
    controller.current = current;
    return downloadAndUpgrade(setUpgrade, current.signal);
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="card-title">ソフトウェアの更新 (ファームウェア)</h2>
        <button
          className="button"
          disabled={check.status === "loading" || running}
          onClick={run}
          type="button"
        >
          {check.status === "loading" ? "確認しています…" : "更新があるか確認する"}
        </button>
      </div>
      {check.status === "idle" ? (
        <p className="muted text-sm">
          「更新があるか確認する」を押すと、各 Deco に新しいソフトウェアがあるかを TP-Link
          のサーバーに問い合わせます (数秒かかります)。
        </p>
      ) : null}
      {check.status === "error" ? (
        <div className="text-red-800 dark:text-red-200" role="alert">
          <ProblemText problem={check.problem} />
        </div>
      ) : null}
      {check.status === "ok" ? (
        <DataList
          badge={FIRMWARE_BADGE}
          columns={FIRMWARE_COLUMNS}
          empty="ルーターが Deco の情報を返しませんでした。"
          getKey={(node) => node.mac ?? node.software_ver ?? ""}
          items={check.data}
          title={FIRMWARE_TITLE}
        />
      ) : null}
      {upgradable ? (
        <button
          className="button button-danger"
          disabled={running}
          onClick={() => setUpgrade({ status: "confirming" })}
          type="button"
        >
          新しい版に更新する
        </button>
      ) : null}
      <UpgradeStatus upgrade={upgrade} />
      <ConfirmDialog
        confirmLabel="更新する"
        destructive={true}
        disabled={false}
        onCancel={() => setUpgrade({ status: "idle" })}
        onConfirm={start}
        open={upgrade.status === "confirming"}
        title="Deco のソフトウェアを更新する"
      >
        <p>
          新しい版をダウンロードしてから、すべての Deco を更新します。更新して再起動する間
          (数分)、インターネットと Wi-Fi
          が使えなくなります。ダウンロードが終わって更新が始まるまで、この画面を開いたままにしてください
          (途中で閉じると、更新は始まりません)。
        </p>
      </ConfirmDialog>
    </section>
  );
}
