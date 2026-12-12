/** API の応答をそのまま読める形で出す。ルーターの応答はファームウェアで形が変わるので、型を決めずに表示する */
export function JsonView({ value }: { value: unknown }) {
  return (
    <pre className="max-h-[32rem] overflow-auto rounded bg-slate-900 p-3 text-slate-100 text-xs">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
