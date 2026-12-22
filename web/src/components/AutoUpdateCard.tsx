import { postAppCloudAutoUpgradeRead, postAppCloudAutoUpgradeWrite } from "@/api/generated";
import { EnableSwitch } from "@/components/EnableSwitch";
import { LoadView } from "@/components/LoadView";
import { RefreshStatus } from "@/components/RefreshStatus";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { readBeforeWrite, settingChangedError } from "@/lib/errors";
import { isRecord } from "@/lib/record";
import { minutesToTime, routerMinutes } from "@/lib/time";
import { useLoad } from "@/lib/useLoad";

const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const MINUTES_PER_DAY = MINUTES_PER_HOUR * HOURS_PER_DAY;
// 時間帯を選び直すときは、Deco アプリと同じく 2 時間の幅で、始まりを毎時 0 分から選ばせる。
const AUTO_UPDATE_WINDOW_MINUTES = 120;
const WINDOW_STARTS = Array.from({ length: HOURS_PER_DAY }, (_, hour) => hour * MINUTES_PER_HOUR);

interface AutoUpdateSetting {
  enabled: boolean;
  /** 自動で更新する時間帯 (0 時からの分) */
  begin: number;
  end: number;
}

async function loadAutoUpdate(signal?: AbortSignal): Promise<AutoUpdateSetting> {
  const result = await postAppCloudAutoUpgradeRead({}, signal === undefined ? {} : { signal });
  if (!(isRecord(result) && typeof result["enable_auto_update"] === "boolean")) {
    throw new Error("auto update setting has no enable_auto_update");
  }
  const begin = routerMinutes(result["time_begin"]);
  const end = routerMinutes(result["time_end"]);
  if (begin === null || end === null) {
    throw new Error("auto update setting has no time_begin or time_end");
  }
  return {
    enabled: result["enable_auto_update"],
    begin,
    end,
  };
}

/**
 * 自動更新の書き込みの params。Deco アプリと同じく、有効か・時間帯の始まり・終わりの 3 つを毎回送る。
 * ルーターは時刻を文字列で返すが、書き込みは数値でないと拒む (文字列では Lua の比較で失敗する)。
 */
function autoUpdateParams(setting: AutoUpdateSetting): Record<string, unknown> {
  return {
    enable_auto_update: setting.enabled,
    time_begin: setting.begin,
    time_end: setting.end,
  };
}

function windowLabel({ begin, end }: { begin: number; end: number }): string {
  return `${minutesToTime(begin)}〜${minutesToTime(end)}`;
}

/** 時間帯の選択肢の値。始まりが同じで終わりの違う時間帯 (読んだ時間帯と 2 時間の選択肢) を区別する */
function windowKey({ begin, end }: { begin: number; end: number }): string {
  return `${begin}-${end}`;
}

function windowFrom(begin: number): { begin: number; end: number } {
  return { begin, end: (begin + AUTO_UPDATE_WINDOW_MINUTES) % MINUTES_PER_DAY };
}

/** 時間帯の選択肢。今の時間帯が選択肢に無ければ、先頭に足して今の値を出す */
function windowOptions(setting: AutoUpdateSetting): { begin: number; end: number }[] {
  const options = WINDOW_STARTS.map(windowFrom);
  const current = options.some(
    (option) => option.begin === setting.begin && option.end === setting.end,
  );
  return current ? options : [{ begin: setting.begin, end: setting.end }, ...options];
}

/** 新しい版を、夜間などの決めた時間帯に自動で入れるか */
export function AutoUpdateCard() {
  const { state, reload } = useLoad(loadAutoUpdate);
  const { request, result, dialog } = useConfirmedWrite(reload);

  function save(next: AutoUpdateSetting, { current }: { current: AutoUpdateSetting }) {
    let action = { title: "自動更新の時間帯を変える", confirmLabel: "変える" };
    if (next.enabled !== current.enabled) {
      action = next.enabled
        ? { title: "自動更新を使う", confirmLabel: "使う" }
        : { title: "自動更新を止める", confirmLabel: "止める" };
    }
    request({
      ...action,
      description: next.enabled
        ? `新しい版があると、毎日 ${windowLabel(next)} の間に自動で更新します。更新中の数分はインターネットが使えなくなります。`
        : "新しい版があっても自動では更新しません。この画面か Deco アプリで更新してください。",
      destructive: false,
      // 変えていない項目も画面に出していた値で送るので、送る直前に読み直し、ほかで変わっていたら送らずに読み直させる。
      send: async () => {
        const latest = await readBeforeWrite(() => loadAutoUpdate());
        if (
          latest.enabled !== current.enabled ||
          latest.begin !== current.begin ||
          latest.end !== current.end
        ) {
          reload();
          throw settingChangedError("auto update setting");
        }
        return postAppCloudAutoUpgradeWrite({ params: autoUpdateParams(next) });
      },
    });
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="card-title">自動更新</h2>
          <p className="muted text-sm">新しい版があれば、決めた時間帯に自動で更新します。</p>
        </div>
        <RefreshStatus autoRefresh={false} onRefresh={reload} states={[state]} />
      </div>
      <LoadView onRetry={reload} state={state}>
        {(setting) => (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm">
              時間帯
              <select
                className="field"
                disabled={!setting.enabled}
                onChange={(event) => {
                  const chosen = windowOptions(setting).find(
                    (option) => windowKey(option) === event.target.value,
                  );
                  if (chosen !== undefined) {
                    save({ ...setting, ...chosen }, { current: setting });
                  }
                }}
                value={windowKey(setting)}
              >
                {windowOptions(setting).map((option) => (
                  <option key={windowKey(option)} value={windowKey(option)}>
                    {windowLabel(option)}
                  </option>
                ))}
              </select>
            </label>
            <EnableSwitch
              enabled={setting.enabled}
              label="自動更新"
              onToggle={() => save({ ...setting, enabled: !setting.enabled }, { current: setting })}
            />
          </div>
        )}
      </LoadView>
      <WriteResultMessage result={result} successMessage="設定しました" />
      {dialog}
    </section>
  );
}
