import { type SubmitEvent, useState } from "react";

import { callApi } from "@/api/client";
import { Details } from "@/components/Details";
import { JsonView } from "@/components/JsonView";
import { LoadView } from "@/components/LoadView";
import { ProblemText } from "@/components/ProblemText";
import { useConfirmedWrite, type Write } from "@/components/useConfirmedWrite";
import { ValueResult, ValueTree } from "@/components/ValueTree";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import type { DedicatedPage } from "@/lib/dedicatedPages";
import { withConfirm } from "@/lib/fields";
import { type ApiOperation, operationLabel } from "@/lib/operations";
import type { LoadState } from "@/lib/useLoad";
import {
  changedParams,
  collectChanges,
  pathKey,
  type RawInput,
  shownValue,
  unappliedChanges,
  type ValueChange,
  type ValuePath,
  valueAt,
} from "@/lib/values";

const BASE = `${import.meta.env.BASE_URL.replace(/\/$/u, "")}/`;

function ChangeTable({ changes }: { changes: readonly ValueChange[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table text-sm">
        <thead>
          <tr>
            <th scope="col">項目</th>
            <th scope="col">変更前</th>
            <th scope="col">変更後</th>
          </tr>
        </thead>
        <tbody>
          {changes.map(({ path, before, after }) => (
            <tr key={pathKey(path)}>
              <td className="font-mono">{path.join(" / ")}</td>
              <td className="font-mono">{shownValue(path, before)}</td>
              <td className="font-mono font-semibold">{shownValue(path, after)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 直前に書き込んだ変更が、読み直した値に入っているか */
function SaveOutcome({ sent, data }: { sent: readonly ValueChange[]; data: unknown }) {
  const unapplied = unappliedChanges(sent, data);
  if (unapplied.length === 0) {
    return (
      <p
        className="rounded-lg bg-emerald-50 p-3 text-emerald-900 text-sm dark:bg-emerald-950 dark:text-emerald-200"
        role="status"
      >
        保存しました。読み直した値に、送った {sent.length} 件の変更が入っています。
      </p>
    );
  }
  return (
    <div
      className="rounded-lg bg-amber-50 p-3 text-amber-900 text-sm dark:bg-amber-950 dark:text-amber-200"
      role="alert"
    >
      <p>ルーターは書き込みを受け付けましたが、読み直した値で次の項目が送った値と違います。</p>
      <ul className="mt-1 list-disc pl-5 font-mono">
        {unapplied.map(({ path, after }) => (
          <li className="break-all" key={pathKey(path)}>
            {path.join(" / ")}: 送った値 {shownValue(path, after)}、今の値{" "}
            {shownValue(path, valueAt(data, path))}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 読み取った値を編集して、変えた項目だけを write で書き込む */
function ValueEditor({
  data,
  write,
  title,
  onRequest,
  onSent,
  onEdit,
}: {
  data: unknown;
  write: ApiOperation;
  title: string;
  onRequest: (write: Write) => void;
  /** 値を編集し始めたときに呼ぶ (前の保存の結果の表示を消す) */
  onEdit: () => void;
  /** ルーターが書き込みを受け付けたときに、送った変更を渡す */
  onSent: (changes: ValueChange[]) => void;
}) {
  const [inputs, setInputs] = useState(new Map<string, { path: ValuePath; input: RawInput }>());
  const { changes, errors } = collectChanges(data, inputs);
  const canSave = changes.length > 0 && errors.size === 0;

  function change(path: ValuePath, input: RawInput) {
    onEdit();
    setInputs((previous) => new Map(previous).set(pathKey(path), { path, input }));
  }

  function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) {
      return;
    }
    const body = withConfirm(write, { params: changedParams(changes) });
    onRequest({
      title: `${title} を保存`,
      description: (
        <div className="space-y-3">
          <p>
            {write.requiresConfirm
              ? "ネットワークを止めるか、元に戻せない操作です。次の値を書き込みますか？"
              : "ルーターの設定を変更します。次の値を書き込みますか？"}
          </p>
          <ChangeTable changes={changes} />
          <Details summary="送る内容 (JSON)">
            <p className="muted mb-1 break-all font-mono">
              {write.method} {write.path}
            </p>
            <JsonView value={body} />
          </Details>
        </div>
      ),
      confirmLabel: "保存する",
      destructive: write.requiresConfirm,
      send: async () => {
        const result = await callApi({
          method: write.method,
          path: write.path,
          query: new URLSearchParams(),
          body,
        });
        // 送った変更は読み直した値に入るはずなので、入力を読み直した値に戻す。
        setInputs(new Map());
        onSent(changes);
        return result;
      },
    });
  }

  return (
    <form className="space-y-3" onSubmit={save}>
      <ValueTree edit={{ inputs, errors, onChange: change }} value={data} />
      {/* 長い設定でも保存のボタンが見えるよう、画面の下端に留める (狭い画面では下部のナビゲーションの上)。
          入力欄は scroll-mb で、フォーカスしたときにこの帯に隠れない位置まで送る。 */}
      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] flex flex-wrap items-center gap-2 border-slate-200 border-t bg-white py-3 sm:bottom-0 dark:border-slate-800 dark:bg-slate-900">
        <button
          className={write.requiresConfirm ? "button button-danger" : "button button-primary"}
          disabled={!canSave}
          type="submit"
        >
          保存{changes.length > 0 ? ` (${changes.length} 件の変更)` : ""}
        </button>
        <button
          className="button"
          disabled={inputs.size === 0}
          onClick={() => setInputs(new Map())}
          type="button"
        >
          変更を取り消す
        </button>
        {errors.size > 0 ? (
          <span className="text-red-700 text-sm dark:text-red-300">
            入力に誤りがある項目を直してください
          </span>
        ) : null}
      </div>
      <Details summary="JSON で見る">
        <JsonView value={data} />
      </Details>
    </form>
  );
}

/**
 * 機能の今の値。read で読んだ値を出し、write があれば編集して書き込ませる。
 * 書き込んだら読み直し、送った値と読み直した値が違う項目を知らせる。
 */
export function CurrentValues({
  read,
  write,
  dedicatedPage,
  title,
  state,
  reload,
}: {
  read: ApiOperation;
  write: ApiOperation | null;
  /** この機能を変える専用の画面。あれば、ここでは表示だけにして、その画面へ案内する */
  dedicatedPage: DedicatedPage | null;
  title: string;
  state: LoadState<unknown>;
  reload: () => void;
}) {
  const save = useConfirmedWrite(reload);
  const [sent, setSent] = useState<{ changes: ValueChange[]; at: number } | null>(null);
  const busy = state.status === "loading" || (state.status === "ok" && state.refreshing);

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="card-title">今の値</h3>
        <div className="flex items-center gap-3">
          {state.status === "ok" ? (
            <span className="muted text-sm">
              {state.refreshing
                ? "読み直しています…"
                : `${state.updatedAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })} に読み取り`}
            </span>
          ) : null}
          <button className="button" disabled={busy} onClick={reload} type="button">
            読み直す
          </button>
        </div>
      </div>
      <p className="muted text-sm">
        <span className="font-mono">{operationLabel(read)}</span> で読み取った値です。
        {dedicatedPage === null ? null : (
          <>
            この設定は
            <a
              className="font-semibold text-sky-800 underline dark:text-sky-300"
              href={`${BASE}${dedicatedPage.path}`}
            >
              「{dedicatedPage.label}」のページ
            </a>
            で変えます。ここで一部の項目だけを書き込むと、ルーターが拒むか、思わぬ設定が変わることがあるためです。
          </>
        )}
        {dedicatedPage === null && write === null
          ? "この値をそのまま書き換える操作 (write・set) はないので、表示だけです。"
          : null}
        {write === null
          ? null
          : `値を変えて「保存」すると、変えた項目だけを ${operationLabel(write)} で書き込みます。`}
      </p>
      {state.status === "ok" && state.refreshError !== null ? (
        <div className="text-amber-900 text-sm dark:text-amber-200" role="alert">
          読み直せませんでした。表示は前回の内容です。
          <ProblemText problem={state.refreshError} />
        </div>
      ) : null}
      {/* 書き込んだ後に読み直した値とだけ比べる (読み直す前の値と比べると、反映されていないように見える) */}
      {state.status === "ok" && sent !== null && state.updatedAt.getTime() > sent.at ? (
        <SaveOutcome data={state.data} sent={sent.changes} />
      ) : null}
      <LoadView onRetry={reload} state={state}>
        {(data) =>
          write === null ? (
            <ValueResult value={data} />
          ) : (
            <ValueEditor
              data={data}
              onRequest={(request) => {
                setSent(null);
                save.request(request);
              }}
              onEdit={() => setSent(null)}
              onSent={(changes) => setSent({ changes, at: Date.now() })}
              title={title}
              write={write}
            />
          )
        }
      </LoadView>
      {save.dialog}
      <WriteResultMessage result={save.result} successMessage="書き込みました" />
    </section>
  );
}
