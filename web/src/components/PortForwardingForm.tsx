import { type ReactNode, type SubmitEvent, useId, useState } from "react";

import type { ClientDevice } from "@/api/generated";
import { deviceNames } from "@/lib/clients";
import {
  type PortForwardingInput,
  PROTOCOL_LABELS,
  type Protocol,
  validatePortForwarding,
} from "@/lib/portForwarding";

const PROTOCOLS: Protocol[] = ["all", "tcp", "udp"];

const EMPTY_INPUT: PortForwardingInput = {
  name: "",
  protocol: "all",
  externalPort: "",
  internalIp: "",
  internalPort: "",
};

/** ポート開放を追加するフォーム。通す先の機器は、つながっている機器を候補に出す */
export function PortForwardingForm({
  clients,
  onSubmit,
}: {
  clients: ClientDevice[];
  onSubmit: (input: PortForwardingInput, deviceName: string | undefined) => void;
}) {
  const id = useId();
  const [input, setInput] = useState(EMPTY_INPUT);
  // 送ろうとした後だけ誤りを出す (入力の途中で誤りを出さない)。
  const [submitted, setSubmitted] = useState(false);
  const errors = submitted ? validatePortForwarding(input) : {};
  const names = deviceNames(clients);
  const candidates = clients.filter((client) => client.online && client.ip);

  function update(patch: Partial<PortForwardingInput>) {
    setInput((previous) => ({ ...previous, ...patch }));
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (Object.keys(validatePortForwarding(input)).length === 0) {
      onSubmit(input, names.get(input.internalIp.trim()));
    }
  }

  const field = (
    key: keyof PortForwardingInput,
    label: string,
    hint: string,
    control: ReactNode,
  ) => (
    <div className="space-y-1">
      <label className="block font-semibold text-sm" htmlFor={`${id}-${key}`}>
        {label}
      </label>
      {control}
      <p className="muted text-sm" id={`${id}-${key}-hint`}>
        {hint}
      </p>
      {errors[key] === undefined ? null : (
        <p className="text-red-700 text-sm dark:text-red-300" id={`${id}-${key}-error`}>
          {errors[key]}
        </p>
      )}
    </div>
  );
  const describedBy = (key: keyof PortForwardingInput) =>
    errors[key] === undefined ? `${id}-${key}-hint` : `${id}-${key}-hint ${id}-${key}-error`;

  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
      {field(
        "name",
        "名前",
        "あとで見分けるための名前 (例: ゲームサーバー)",
        <input
          aria-describedby={describedBy("name")}
          aria-invalid={errors.name !== undefined}
          className="field w-full"
          id={`${id}-name`}
          onChange={(event) => update({ name: event.target.value })}
          value={input.name}
        />,
      )}
      {field(
        "protocol",
        "プロトコル",
        "分からなければ「TCP と UDP」のままにします",
        <select
          aria-describedby={describedBy("protocol")}
          className="field w-full"
          id={`${id}-protocol`}
          onChange={(event) =>
            update({
              protocol: PROTOCOLS.find((protocol) => protocol === event.target.value) ?? "all",
            })
          }
          value={input.protocol}
        >
          {PROTOCOLS.map((protocol) => (
            <option key={protocol} value={protocol}>
              {PROTOCOL_LABELS[protocol]}
            </option>
          ))}
        </select>,
      )}
      {field(
        "externalPort",
        "インターネット側のポート",
        "1 つ (8080) か範囲 (8000-8010)",
        <input
          aria-describedby={describedBy("externalPort")}
          aria-invalid={errors.externalPort !== undefined}
          className="field w-full tabular-nums"
          id={`${id}-externalPort`}
          inputMode="numeric"
          onChange={(event) => update({ externalPort: event.target.value })}
          value={input.externalPort}
        />,
      )}
      {field(
        "internalIp",
        "通す先の機器 (IP アドレス)",
        "つながっている機器は候補から選べます",
        <>
          <input
            aria-describedby={describedBy("internalIp")}
            aria-invalid={errors.internalIp !== undefined}
            className="field w-full tabular-nums"
            id={`${id}-internalIp`}
            inputMode="decimal"
            list={`${id}-devices`}
            onChange={(event) => update({ internalIp: event.target.value })}
            value={input.internalIp}
          />
          <datalist id={`${id}-devices`}>
            {candidates.map((client) => (
              <option key={client.mac ?? client.ip} value={client.ip ?? ""}>
                {client.name ?? ""}
              </option>
            ))}
          </datalist>
        </>,
      )}
      {field(
        "internalPort",
        "機器側のポート",
        "空ならインターネット側と同じポート",
        <input
          aria-describedby={describedBy("internalPort")}
          aria-invalid={errors.internalPort !== undefined}
          className="field w-full tabular-nums"
          id={`${id}-internalPort`}
          inputMode="numeric"
          onChange={(event) => update({ internalPort: event.target.value })}
          value={input.internalPort}
        />,
      )}
      <div className="flex items-end">
        <button className="button button-primary" type="submit">
          追加する
        </button>
      </div>
    </form>
  );
}
