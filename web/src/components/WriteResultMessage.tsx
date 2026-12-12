import type { WriteResult } from "@/components/useConfirmedWrite";

/** 直前に送った書き込みの成否 */
export function WriteResultMessage({ result }: { result: WriteResult<unknown> | null }) {
  if (result === null) {
    return null;
  }
  return result.ok ? (
    <p className="text-emerald-700 text-sm" role="status">
      {result.title}: 完了しました
    </p>
  ) : (
    <p className="text-red-700 text-sm" role="alert">
      {result.title}: {result.message}
    </p>
  );
}
