import { postAppWirelessMloNetworkRead, postAppWirelessMloNetworkWrite } from "@/api/generated";
import { encodeBase64Text } from "@/lib/base64";
import { readBeforeWrite } from "@/lib/errors";
import { isRecord } from "@/lib/record";

// このページから送る MLO の変更の順番 (前の変更が終わってから、次の変更の読み取りを始める)。
let queue: Promise<unknown> = Promise.resolve();

async function readMlo(signal?: AbortSignal): Promise<Record<string, unknown>> {
  const result = await postAppWirelessMloNetworkRead({}, signal === undefined ? {} : { signal });
  const mlo = isRecord(result) ? result["mlo"] : undefined;
  if (!isRecord(mlo)) {
    throw new Error("MLO setting has no mlo");
  }
  return mlo;
}

/** MLO の Wi-Fi の設定のうち、画面から変えられる項目。ssid と password は平文 */
export interface MloPatch {
  enable?: boolean;
  ssid?: string;
  password?: string;
  enable_hide_ssid?: boolean;
  band?: string[];
}

/** MLO の Wi-Fi が使う帯域の組み合わせ。choices は、ルーターが選ばせる組み合わせ */
export interface MloBands {
  band: string[];
  choices: string[][];
}

/**
 * MLO の Wi-Fi の設定を変える。ルーターは一部の項目だけを送ると MLO を無効にしてしまうので、
 * 送る直前に今の設定を読み、変えた項目を上書きした全項目を送る (ssid・password は base64)。
 * このページからの変更は、読んでから書き終わるまでを 1 つずつ行い、先の変更を古い値で書き戻さない
 * (ほかのタブや Deco アプリからの同時の変更は防げない)。
 */
export function updateMlo(patch: MloPatch): Promise<unknown> {
  const run = queue.then(async () => {
    const { band_list: _, ...current } = await readBeforeWrite(() => readMlo());
    const { ssid, password, ...rest } = patch;
    return postAppWirelessMloNetworkWrite({
      params: {
        mlo: {
          ...current,
          ...rest,
          ...(ssid === undefined ? {} : { ssid: encodeBase64Text(ssid) }),
          ...(password === undefined ? {} : { password: encodeBase64Text(password) }),
        },
      },
    });
  });
  // 先の変更が失敗しても、次の変更は送る (失敗は、その変更を送った呼び出し元に返す)。
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function loadMloBands(signal: AbortSignal): Promise<MloBands> {
  const mlo = await readMlo(signal);
  const isBands = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every((item) => typeof item === "string");
  const choices = mlo["band_list"];
  return {
    band: isBands(mlo["band"]) ? mlo["band"] : [],
    choices: Array.isArray(choices) ? choices.filter(isBands) : [],
  };
}
