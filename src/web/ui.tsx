import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Check, ChevronDown, Copy, Download, X } from "lucide-react";
import { people } from "../contract/desk.ts";
import type { Role } from "../contract/operation.ts";

export const short = (s: string) => s.slice(0, 10);
export const human = (s: string) =>
  s.replace(/([a-z])([A-Z])/gu, "$1 $2").replace(/^./u, (c) => c.toUpperCase());
export const person = (key: string) => people[key.split(".")[1] as Role] ?? "Order assistant";
export const time = (s: string) => new Date(s).toISOString().slice(11, 19) + " UTC";
export const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n / 100);
export const number = (n: number) => n.toLocaleString("en-US");
export const asText = (data: unknown) =>
  typeof data === "string" ? data : JSON.stringify(data, null, 2);

export function Code({ value, name }: { value: unknown; name: string }) {
  const [copied, setCopied] = useState(false);
  const [fail, setFail] = useState(false);
  const code = asText(value);
  const ref = useRef<HTMLPreElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setFail(true);
      const select = window.getSelection();
      if (ref.current) select?.selectAllChildren(ref.current);
    }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([code], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }
  return (
    <div className="code">
      <div>
        <span className="mono">{name}</span>
        <div className="tools">
          <button type="button" className="text-btn" onClick={copy}>
            {copied ? <Check /> : <Copy />}
            {copied ? "Copied" : fail ? "Select and copy" : "Copy"}
          </button>
          <button type="button" className="text-btn" onClick={download}>
            <Download />
            Save
          </button>
        </div>
      </div>
      <pre ref={ref} tabIndex={0} aria-label={name}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
// A native modal makes the page inert, but the browser can still tab into its own chrome.
// Recompute the ends after any form change or disclosure inside the dialog.
export function wrapFocus(event: KeyboardEvent<HTMLElement>) {
  if (
    event.key !== "Tab" ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey
  )
    return;
  const stops = [
    ...event.currentTarget.querySelectorAll<HTMLElement | SVGElement>(
      "button, a[href], input, select, textarea, summary, [tabindex], [contenteditable=true]",
    ),
  ].filter(
    (node) =>
      node.tabIndex >= 0 &&
      !node.matches(":disabled") &&
      !node.closest("[inert]") &&
      node.getClientRects().length > 0 &&
      getComputedStyle(node).visibility === "visible",
  );
  const first = stops[0];
  const last = stops.at(-1);
  if (event.target !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  (event.shiftKey ? last : first)?.focus();
}

export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    // Close before React detaches the dialog so the browser restores the opener.
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      aria-modal="true"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else wrapFocus(event);
      }}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="modal-box">
        <div className="row modal-head">
          <h2 id={heading}>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close dialog" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Dropdown<T extends string>({
  value,
  choices,
  label,
  change,
  children,
  disabled,
}: {
  value: T;
  choices: Record<string, string>;
  label: string;
  change: (k: T) => void;
  children?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="dropdown">
      {children ?? choices[value]}
      <ChevronDown aria-hidden="true" />
      <select
        aria-label={label}
        disabled={disabled}
        value={value}
        onChange={(e) => change(e.currentTarget.value as T)}
      >
        {Object.entries(choices).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </div>
  );
}
export function Guidance({ installed }: { installed: boolean }) {
  return (
    <div className="guide">
      <p>
        {installed
          ? "A rule is already installed. Open Lineage, select RQ-1042 and choose Ask this graph to trace the decision back to its source."
          : "Create a rule that changes which suppliers can receive a purchase order."}{" "}
        The records, companies and roles are fictional.
      </p>
      <ol>
        {!installed && (
          <>
            <li>
              <strong>Model steward</strong> Open <b>Knowledge</b>. If a note is already open,
              choose <b>New note</b>. Review the conversation and select <b>Ingest note</b>. Choose{" "}
              <b>Draft purchase rule</b> to check the quotes, fields and supplier link. Record who
              confirmed any open business question.
            </li>
            <li>
              <strong>Model steward</strong> Select <b>Preview impact</b> and <b>Approve draft</b>.
              Compare the dashed links with <b>Current only</b>. Choose{" "}
              <b>Review for installation</b>
              and install the version when ready. The separate <b>Ontology</b> page also accepts a
              structured note.
            </li>
          </>
        )}
        <li>
          <strong>Buyer</strong> Open <b>Purchasing</b>, select RQ-1042 and try creating the order.
          Compare the refusal with the SDK and the agent. The agent needs a separate grant.
        </li>
        <li>
          <strong>Buyer</strong> Choose <b>Load example</b>, inspect the fields and select{" "}
          <b>Submit for review</b>.
        </li>
        <li>
          <strong>Quality</strong> Check the document, supplier, material and date. Approve or
          reject the exact revision.
        </li>
        <li>
          <strong>Buyer</strong> Try the order again. Open its receipt to follow the decision back
          to the rule. A model steward can open the original conversation from the decision log.
        </li>
      </ol>
      <p>
        Switch to Juniper Bakery to see what the same label means there. To build a rule from a
        conversation, select <b>New exercise</b>, then open <b>Knowledge</b> as the model steward. A
        new exercise replaces this sandbox. Your inventory stays unchanged.
      </p>
      <p className="muted">
        The server checks your chosen role for each action. Orders stay in the exercise and never
        reach a supplier. If live tools are available, review the fictional text and permitted
        records before you choose <b>Send to Haiku</b> via OpenRouter.
      </p>
    </div>
  );
}
