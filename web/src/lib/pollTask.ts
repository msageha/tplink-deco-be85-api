import { wait } from "@/lib/wait";

const FAILED_READS_TO_GIVE_UP = 5;

/**
 * ルーターが処理を続けている間、進み具合を `intervalMs` ごとに `read` で読み、読めた値を順に渡す。終わりは呼び出し元が
 * 値を見て決める。処理の合間は一時的に読めないことがあるので、失敗しても次の間隔で読み直し、5 回続けて失敗したら最後の失敗を
 * 投げる。`signal` が中断されたら、読み直さずに失敗する。
 */
export async function* pollTask<T>(
  read: () => Promise<T>,
  { intervalMs, signal }: { intervalMs: number; signal: AbortSignal },
): AsyncGenerator<T, never> {
  let failures = 0;
  while (true) {
    // biome-ignore lint/performance/noAwaitInLoops: 前の読み取りが終わってから、間を空けて次を読む
    await wait(intervalMs, signal);
    const outcome = await read().then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    signal.throwIfAborted();
    if (outcome.ok) {
      failures = 0;
      yield outcome.value;
    } else {
      failures += 1;
      if (failures >= FAILED_READS_TO_GIVE_UP) {
        throw outcome.error;
      }
    }
  }
}
