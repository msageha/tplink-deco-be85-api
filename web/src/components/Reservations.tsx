import { type SubmitEvent, useEffect, useId, useRef, useState } from "react";

import {
  type ClientDevice,
  postLuciClientAddrReservationAdd,
  postLuciClientAddrReservationGetlist,
  postLuciClientAddrReservationModify,
  postLuciClientAddrReservationRemove,
} from "@/api/generated";
import { type Column, DataList } from "@/components/DataList";
import { LoadView } from "@/components/LoadView";
import { RefreshStatus } from "@/components/RefreshStatus";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { isIpv4, normalizeMac } from "@/lib/address";
import { isRecord } from "@/lib/record";
import { useLoad } from "@/lib/useLoad";

interface Reservation {
  mac: string;
  ip: string;
}

async function loadReservations(signal: AbortSignal) {
  const result = await postLuciClientAddrReservationGetlist({}, { signal });
  if (!isRecord(result)) {
    throw new Error("reservation list is not an object");
  }
  const list = result["reservation_list"];
  const max = result["reservation_list_max_count"];
  return {
    reservations: Array.isArray(list)
      ? list.flatMap((entry: unknown) =>
          isRecord(entry) && typeof entry["mac"] === "string" && typeof entry["ip"] === "string"
            ? [{ mac: entry["mac"], ip: entry["ip"] }]
            : [],
        )
      : [],
    maxCount: typeof max === "number" ? max : null,
  };
}

/** 入力の誤り。MAC アドレスと IP アドレスの欄ごとに、直し方の文を返す */
function validate(
  input: Reservation,
  { others }: { others: Reservation[] },
): Partial<Record<keyof Reservation, string>> {
  const errors: Partial<Record<keyof Reservation, string>> = {};
  const mac = normalizeMac(input.mac);
  if (mac === null) {
    errors.mac = "AA-BB-CC-DD-EE-FF のような MAC アドレスを入れるか、候補から機器を選んでください";
  } else if (others.some((reservation) => reservation.mac === mac)) {
    errors.mac = "この機器には、もう IP アドレスを固定しています";
  }
  const ip = input.ip.trim();
  if (!isIpv4(ip)) {
    errors.ip = "192.168.68.10 のような IPv4 アドレスを入れてください";
  } else if (others.some((reservation) => reservation.ip === ip)) {
    errors.ip = "この IP アドレスは、ほかの機器に固定しています";
  }
  return errors;
}

/** 予約の追加・変更のフォーム。initial を渡すと、その予約の変更として作る */
function ReservationForm({
  clients,
  initial,
  others,
  submitLabel,
  focusOnOpen = false,
  onSubmit,
  onCancel,
}: {
  clients: ClientDevice[];
  initial: Reservation;
  /** ほかの予約。同じ機器・IP アドレスの重複を確かめる */
  others: Reservation[];
  submitLabel: string;
  /** 開いたときに入力欄へフォーカスを移すか (変更のフォームは、押したボタンの離れた場所に開くため) */
  focusOnOpen?: boolean;
  onSubmit: (reservation: Reservation) => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const [input, setInput] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const macInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusOnOpen) {
      macInput.current?.focus();
    }
  }, [focusOnOpen]);
  const errors = submitted ? validate(input, { others }) : {};

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    const mac = normalizeMac(input.mac);
    if (mac !== null && Object.keys(validate(input, { others })).length === 0) {
      onSubmit({ mac, ip: input.ip.trim() });
    }
  }

  return (
    <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-start" onSubmit={submit}>
      <div className="space-y-1">
        <label className="block font-semibold text-sm" htmlFor={`${id}-mac`}>
          機器 (MAC アドレス)
        </label>
        <input
          aria-describedby={errors.mac === undefined ? undefined : `${id}-mac-error`}
          aria-invalid={errors.mac !== undefined}
          className="field w-full font-mono"
          id={`${id}-mac`}
          list={`${id}-devices`}
          ref={macInput}
          onChange={(event) => setInput((previous) => ({ ...previous, mac: event.target.value }))}
          spellCheck={false}
          value={input.mac}
        />
        <datalist id={`${id}-devices`}>
          {clients.flatMap((client) =>
            client.mac ? (
              <option key={client.mac} value={client.mac}>
                {[client.name, client.ip].filter(Boolean).join(" ")}
              </option>
            ) : (
              []
            ),
          )}
        </datalist>
        {errors.mac === undefined ? null : (
          <p className="text-red-700 text-sm dark:text-red-300" id={`${id}-mac-error`}>
            {errors.mac}
          </p>
        )}
      </div>
      <div className="space-y-1">
        <label className="block font-semibold text-sm" htmlFor={`${id}-ip`}>
          固定する IP アドレス
        </label>
        <input
          aria-describedby={errors.ip === undefined ? undefined : `${id}-ip-error`}
          aria-invalid={errors.ip !== undefined}
          className="field w-full tabular-nums"
          id={`${id}-ip`}
          inputMode="decimal"
          onChange={(event) => setInput((previous) => ({ ...previous, ip: event.target.value }))}
          value={input.ip}
        />
        {errors.ip === undefined ? null : (
          <p className="text-red-700 text-sm dark:text-red-300" id={`${id}-ip-error`}>
            {errors.ip}
          </p>
        )}
      </div>
      <div className="flex gap-2 sm:pt-6">
        <button className="button button-primary" type="submit">
          {submitLabel}
        </button>
        {onCancel === undefined ? null : (
          <button className="button" onClick={onCancel} type="button">
            やめる
          </button>
        )}
      </div>
    </form>
  );
}

/**
 * 機器ごとの IP アドレスの固定 (DHCP の予約)。clients は、MAC アドレスから機器の名前を引くのと、
 * 追加するときの候補に使う (読めていなければ空)。
 */
export function Reservations({ clients }: { clients: ClientDevice[] }) {
  const { state, reload } = useLoad(loadReservations);
  const { request, result, dialog } = useConfirmedWrite(reload);
  // 変更中の予約の MAC アドレス。
  const [editing, setEditing] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const names = new Map(
    clients.flatMap((client) =>
      client.mac && client.name ? [[client.mac, client.name] as const] : [],
    ),
  );

  function label(mac: string): string {
    const name = names.get(mac);
    return name === undefined ? mac : `「${name}」`;
  }

  function add(reservation: Reservation) {
    request({
      title: "IP アドレスを固定",
      description: `${label(reservation.mac)} に、いつも ${reservation.ip} を割り当てます。機器がつなぎ直したときから使われます。`,
      confirmLabel: "固定する",
      destructive: false,
      send: async () => {
        const response = await postLuciClientAddrReservationAdd({
          params: { reservation_list: [reservation] },
        });
        setFormKey((key) => key + 1);
        return response;
      },
    });
  }

  function modify(original: Reservation, next: Reservation) {
    request({
      title: "固定した IP アドレスを変更",
      description:
        original.mac === next.mac
          ? `${label(original.mac)} に固定する IP アドレスを、${original.ip} から ${next.ip} に変えます。機器がつなぎ直したときから使われます。`
          : `${label(original.mac)} に固定していた ${original.ip} を、${label(next.mac)} に ${next.ip} として固定し直します。機器がつなぎ直したときから使われます。`,
      confirmLabel: "変更する",
      destructive: false,
      send: async () => {
        const response = await postLuciClientAddrReservationModify({
          params: {
            mac: next.mac,
            ip: next.ip,
            original_mac: original.mac,
            original_ip: original.ip,
          },
        });
        setEditing(null);
        return response;
      },
    });
  }

  function remove(reservation: Reservation) {
    request({
      title: "IP アドレスの固定をやめる",
      description: `${label(reservation.mac)} の ${reservation.ip} の固定をやめます。次につなぎ直したときに、別の IP アドレスになることがあります。`,
      confirmLabel: "やめる",
      destructive: true,
      send: () =>
        postLuciClientAddrReservationRemove({ params: { reservation_list: [reservation.mac] } }),
    });
  }

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="card-title">IP アドレスの固定 (DHCP の予約)</h2>
          <p className="muted text-sm">
            機器に、いつも同じ IP アドレスを割り当てます。予約をほかの仕組み
            (機器の一覧のファイルからの自動の同期など)
            でも管理しているときは、そちらと違う変更は、次の同期で元に戻ります。
          </p>
        </div>
        <RefreshStatus autoRefresh={false} onRefresh={reload} states={[state]} />
      </div>
      <LoadView onRetry={reload} state={state}>
        {({ reservations, maxCount }) => {
          const columns: Column<Reservation>[] = [
            {
              label: "IP アドレス",
              render: (item) => <span className="tabular-nums">{item.ip}</span>,
            },
            {
              label: "MAC アドレス",
              render: (item) => <span className="font-mono text-sm">{item.mac}</span>,
            },
            {
              label: "操作",
              render: (item) => (
                <div className="flex gap-2">
                  <button
                    aria-label={`${label(item.mac)} の固定を変更`}
                    className="button"
                    onClick={() => setEditing(item.mac)}
                    type="button"
                  >
                    変更
                  </button>
                  <button
                    aria-label={`${label(item.mac)} の固定を削除`}
                    className="button"
                    onClick={() => remove(item)}
                    type="button"
                  >
                    削除
                  </button>
                </div>
              ),
            },
          ];
          const target = reservations.find((item) => item.mac === editing);
          return (
            <div className="space-y-3">
              {target === undefined ? null : (
                <div className="rounded-xl border border-sky-300 p-3 dark:border-sky-800">
                  <h3 className="mb-2 font-semibold">{label(target.mac)} の固定を変更</h3>
                  <ReservationForm
                    clients={clients}
                    initial={target}
                    focusOnOpen={true}
                    key={target.mac}
                    onCancel={() => setEditing(null)}
                    onSubmit={(next) => modify(target, next)}
                    others={reservations.filter((item) => item !== target)}
                    submitLabel="変更する"
                  />
                </div>
              )}
              <DataList
                columns={columns}
                empty="IP アドレスを固定した機器はありません。"
                getKey={(item) => item.mac}
                items={reservations.toSorted((a, b) =>
                  a.ip.localeCompare(b.ip, "en", { numeric: true }),
                )}
                title={{
                  label: "機器",
                  render: (item) => names.get(item.mac) ?? "名前の分からない機器",
                }}
              />
              {maxCount === null ? null : (
                <p className="muted text-sm">
                  {reservations.length} / {maxCount} 件
                </p>
              )}
              <div className="space-y-2 border-slate-200 border-t pt-4 dark:border-slate-800">
                <h3 className="font-semibold">追加する</h3>
                <ReservationForm
                  clients={clients}
                  initial={{ mac: "", ip: "" }}
                  key={formKey}
                  onSubmit={add}
                  others={reservations}
                  submitLabel="固定する"
                />
              </div>
            </div>
          );
        }}
      </LoadView>
      <WriteResultMessage result={result} successMessage="設定しました" />
      {dialog}
    </section>
  );
}
