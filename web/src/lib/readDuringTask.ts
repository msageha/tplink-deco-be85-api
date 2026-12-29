import { wait } from "@/lib/wait";

const FAILED_READS_TO_GIVE_UP = 5;

/**
 * ルーターが処理を続けている間に、その進み具合を `read` で読む。処理の合間は一時的に読めないことがあるので、失敗しても
 * `intervalMs` を空けて読み直し、5 回続けて失敗したら最後の失敗を投げる。`signal` が中断されたら、読み直さずに失敗する。
 */
export async function readDuringTask<T>(
  read: () => Promise<T>,
  { intervalMs, signal }: { intervalMs: number; signal: AbortSignal },
): Promise<T> {
  for (let failures = 1; ; failures += 1) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: 前の読み取りが失敗したときだけ読み直す
      const value = await read();
      signal.throwIfAborted();
      return value;
    } catch (error) {
      if (signal.aborted || failures >= FAILED_READS_TO_GIVE_UP) {
        throw error;
      }
    }
    await wait(intervalMs, signal);
  }
}
