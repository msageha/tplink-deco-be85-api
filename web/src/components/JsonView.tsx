/** API の応答をそのまま読める形で出す。ルーターの応答はファームウェアで形が変わるので、型を決めずに表示する */
export function JsonView({ value }: { value: unknown }) {
  return (
    <pre className="max-h-[60dvh] overflow-auto rounded-lg bg-slate-950 p-3 text-slate-100 text-sm">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
