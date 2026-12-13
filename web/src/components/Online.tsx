/** オンライン / オフラインのバッジ。ルーターが状態を返さなかったときは不明と出す */
export function Online({ online }: { online: boolean | null | undefined }) {
  if (online === null || online === undefined) {
    return <span className="badge badge-off">不明</span>;
  }
  return online ? (
    <span className="badge badge-ok">
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
      オンライン
    </span>
  ) : (
    <span className="badge badge-off">
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-slate-400" />
      オフライン
    </span>
  );
}
