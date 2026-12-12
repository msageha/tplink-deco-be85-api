/** オンライン / オフラインの表示。ルーターが状態を返さなかったときは不明と出す */
export function Online({ online }: { online: boolean | null | undefined }) {
  if (online === null || online === undefined) {
    return <span className="text-slate-500">不明</span>;
  }
  return online ? (
    <span className="text-emerald-700">● オンライン</span>
  ) : (
    <span className="text-slate-500">○ オフライン</span>
  );
}
