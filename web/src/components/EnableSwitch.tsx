/**
 * Wi-Fi の有効・無効のスイッチ。押してもすぐには切り替えず、確認のダイアログを開く (onToggle)。
 * 表示は今のルーターの状態で、確定して読み直すまで変わらない。
 */
export function EnableSwitch({
  enabled,
  label,
  onToggle,
}: {
  enabled: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      aria-checked={enabled}
      aria-label={label}
      className="flex min-h-11 shrink-0 items-center gap-2 text-sm"
      onClick={onToggle}
      role="switch"
      type="button"
    >
      <span className={enabled ? "font-medium text-emerald-700 dark:text-emerald-400" : "muted"}>
        {enabled ? "有効" : "無効"}
      </span>
      <span
        aria-hidden="true"
        className={`relative h-7 w-12 rounded-full transition-colors ${
          enabled ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-700"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0 h-6 w-6 rounded-full bg-white shadow transition-transform ${
            enabled ? "translate-x-5.5" : "translate-x-0.5"
          }`}
        />
      </span>
    </button>
  );
}
