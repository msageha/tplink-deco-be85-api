import type { ReactNode } from "react";

export interface Column<T> {
  label: string;
  render: (item: T) => ReactNode;
}

/**
 * 項目の一覧。広い画面では表、狭い画面 (sm 未満) では 1 項目 1 枚のカードで出す。
 * カードでは title を見出しに、badge を右上に、columns を「列名: 値」の行に並べる。
 */
export function DataList<T>({
  items,
  getKey,
  title,
  badge,
  columns,
  empty,
}: {
  items: T[];
  getKey: (item: T) => string;
  title: Column<T>;
  badge?: Column<T>;
  columns: Column<T>[];
  empty: string;
}) {
  if (items.length === 0) {
    return <p className="muted py-6 text-center text-sm">{empty}</p>;
  }
  const tableColumns = [title, ...columns, ...(badge === undefined ? [] : [badge])];
  // ルーターの一覧には同じ MAC の行が入りうるので、2 つ目以降には番号を付けて key を重ねない。
  const seen = new Map<string, number>();
  const rows = items.map((item) => {
    const key = getKey(item);
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return { item, key: count === 0 ? key : `${key}#${count}` };
  });
  return (
    <>
      <ul className="space-y-2 sm:hidden">
        {rows.map(({ item, key }) => (
          <li className="rounded-xl border border-slate-200 p-3 dark:border-slate-800" key={key}>
            <div className="flex items-start justify-between gap-2">
              <span className="break-all font-medium">{title.render(item)}</span>
              {badge === undefined ? null : badge.render(item)}
            </div>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              {columns.map((column) => (
                <div className="contents" key={column.label}>
                  <dt className="muted">{column.label}</dt>
                  <dd className="break-all">{column.render(item)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <table className="data-table">
          <thead>
            <tr>
              {tableColumns.map((column) => (
                <th key={column.label} scope="col">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item, key }) => (
              <tr key={key}>
                {tableColumns.map((column) => (
                  <td key={column.label}>{column.render(item)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
