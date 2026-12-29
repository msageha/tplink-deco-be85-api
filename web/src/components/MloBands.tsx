import { useEffect, useRef } from "react";

import { LoadView } from "@/components/LoadView";
import { ProblemText } from "@/components/ProblemText";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { loadMloBands, updateMlo } from "@/lib/mlo";
import { useLoad } from "@/lib/useLoad";

// ルーターが MLO の帯域に使う名前を、画面の表記にする。ほかの値はそのまま出す。
const BAND_NAMES: Record<string, string> = { band2: "2.4 GHz", band5: "5 GHz", band6: "6 GHz" };

function bandsLabel(bands: string[]): string {
  return bands.map((band) => BAND_NAMES[band] ?? band).join(" + ");
}

/** MLO の Wi-Fi が同時に使う帯域の組み合わせを選ぶ。帯域は MLO の有効・無効で変わるので、`mloEnabled` が変わったら読み直す */
export function MloBands({ mloEnabled }: { mloEnabled: boolean | null | undefined }) {
  const { state, reload } = useLoad(loadMloBands);
  const loadedFor = useRef(mloEnabled);
  useEffect(() => {
    if (loadedFor.current !== mloEnabled) {
      loadedFor.current = mloEnabled;
      reload();
    }
  }, [mloEnabled, reload]);
  const { request, result, dialog } = useConfirmedWrite(reload);

  function choose(bands: string[], current: string[]) {
    request({
      title: "MLO で使う帯域を変える",
      description: `MLO の Wi-Fi が同時に使う帯域を、${bandsLabel(current)} から ${bandsLabel(bands)} に変えます。MLO の Wi-Fi につないでいる機器は一度切れます。`,
      confirmLabel: "変える",
      destructive: false,
      send: () => updateMlo({ band: bands }),
    });
  }

  return (
    <div className="space-y-2">
      {state.status === "ok" && state.refreshError !== null ? (
        <div
          className="flex flex-wrap items-center gap-3 text-amber-900 text-sm dark:text-amber-200"
          role="alert"
        >
          <div>
            使う帯域を読み直せませんでした。表示は前回の内容です。
            <ProblemText problem={state.refreshError} />
          </div>
          <button className="button" onClick={reload} type="button">
            もう一度読み込む
          </button>
        </div>
      ) : null}
      <LoadView onRetry={reload} state={state}>
        {({ band, choices }) =>
          choices.length === 0 ? null : (
            <label className="flex flex-wrap items-center gap-2 text-sm">
              使う帯域
              <select
                className="field"
                onChange={(event) => {
                  const chosen = choices.find((choice) => choice.join(",") === event.target.value);
                  if (chosen !== undefined) {
                    choose(chosen, band);
                  }
                }}
                value={band.join(",")}
              >
                {/* 今の組み合わせが選択肢に無いとき (MLO が無効で空のときなど) も、今の値を出す */}
                {choices.some((choice) => choice.join(",") === band.join(",")) ? null : (
                  <option value={band.join(",")}>
                    {band.length === 0 ? "なし" : bandsLabel(band)}
                  </option>
                )}
                {choices.map((choice) => (
                  <option key={choice.join(",")} value={choice.join(",")}>
                    {bandsLabel(choice)}
                  </option>
                ))}
              </select>
            </label>
          )
        }
      </LoadView>
      <WriteResultMessage result={result} successMessage="設定しました" />
      {dialog}
    </div>
  );
}
