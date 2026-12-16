import { useState } from "react";
import { BookOpenText, Check, CircleHelp, FilePlus2, Minus, Quote, Tag } from "lucide-react";
import type { Reading, Passage } from "../../contract/reading.ts";
import { categories, type Category, type Scalar } from "../../contract/model.ts";
import type { RuleValues } from "../../contract/draft.ts";

export interface InputValues {
  document: string;
  category: Category | "";
  fields: { label: string; kind: Scalar | "" }[];
  link: string;
}

export function prefill(reading: Reading): InputValues {
  return {
    category: reading.category ?? "",
    document: reading.document ?? "",
    link: reading.link ?? "",
    fields: reading.fields.length
      ? reading.fields.slice(0, 5).map((f) => ({ label: f.label, kind: f.kind ?? "" }))
      : [{ label: "", kind: "" }],
  };
}

export function complete(input: InputValues): RuleValues | null {
  const label = input.document.trim(),
    link = input.link.trim();
  if (!label || !input.category || !link || input.fields.length < 1 || input.fields.length > 5)
    return null;
  const fields: { label: string; kind: Scalar }[] = [];
  for (const field of input.fields) {
    if (!field.label.trim() || !field.kind) return null;
    fields.push({ label: field.label.trim(), kind: field.kind });
  }
  return { category: input.category, document: label, link, fields };
}

function PassageCard({ passage: p, reading: r }: { passage: Passage; reading: Reading }) {
  const hints = [
    ...r.documents.map((d) => ({ ...d, kind: "document" })),
    ...r.categories.map((c) => ({ ...c, kind: "category" })),
    ...r.links.map((l) => ({ ...l, kind: "link" })),
    ...r.fields.map((f) => ({ ...f, kind: "field" })),
  ]
    .filter((i) => i.start >= p.start && i.end <= p.end)
    .sort((a, b) => a.start - b.start);
  let at = 0;
  const tokens = hints.flatMap((h) => {
    if (h.start - p.start < at) return [];
    const text = p.quote.slice(at, h.start - p.start);
    at = h.end - p.start;
    return [
      text,
      <mark key={h.start} className={"rd-hint " + h.kind}>
        {p.quote.slice(h.start - p.start, at)}
      </mark>,
    ];
  });
  return (
    <article className={"rd-passage " + p.stance}>
      <div>
        <strong>{p.speaker ?? "Source"}</strong>
        {p.stance !== "statement" ? (
          <span>
            <CircleHelp />
            {p.stance === "question" ? "Open question" : "Check wording"}
          </span>
        ) : null}
        <small>
          {p.start}–{p.end}
        </small>
      </div>
      <blockquote>
        {tokens}
        {p.quote.slice(at)}
      </blockquote>
    </article>
  );
}

/** Always show quoted language separately from editable labels or suggested types. */
export function Passages({ reading }: { reading: Reading }) {
  const [all, toggle] = useState(false);
  const count = reading.passages.length;
  return (
    <section className="rd-quotes">
      <h3>
        <Quote />
        Source passages <small>{count}</small>
      </h3>
      {count ? (
        <>
          <div className="rd-passage-list">
            {(all ? reading.passages : reading.passages.slice(0, 4)).map((p) => (
              <PassageCard key={p.start} passage={p} reading={reading} />
            ))}
          </div>
          {count > 4 ? (
            <button className="text-btn" type="button" onClick={() => toggle(!all)}>
              {all ? "Show fewer" : "Read all " + count + " passages"}
            </button>
          ) : null}
        </>
      ) : (
        <p>No supported purchasing language was identified in this note.</p>
      )}
    </section>
  );
}

export function ValueEditor({
  value,
  onChange,
  reading,
  disabled,
}: {
  value: InputValues;
  onChange: (v: InputValues) => void;
  reading: Reading;
  disabled: boolean;
}) {
  const update = (v: Partial<InputValues>) => onChange({ ...value, ...v });
  function changeField(i: number, delta: Partial<InputValues["fields"][number]>) {
    update({ fields: value.fields.map((row, j) => (i === j ? { ...row, ...delta } : row)) });
  }
  const choices = [...new Set(reading.documents.map((x) => x.value))];
  return (
    <fieldset disabled={disabled} className="rd-input">
      <legend>
        <BookOpenText />
        Purchase condition
      </legend>
      <p className="rd-constant">
        For a new supplier, Quality must approve this document before a buyer or an authorized tool
        can create a purchase order.
      </p>
      <div className="rd-pair">
        <label className="kg-field">
          Material category
          <select
            value={value.category}
            onChange={(e) => update({ category: e.target.value as Category | "" })}
          >
            <option value="">Choose a category…</option>
            {Object.entries(categories).map(([key, v]) => (
              <option value={key} key={key}>
                {v[0]!.toUpperCase() + v.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label className="kg-field">
          Document class
          <input
            maxLength={64}
            value={value.document}
            placeholder="Name the required document"
            onChange={(e) => update({ document: e.target.value })}
          />
        </label>
      </div>
      {choices.length > 1 ? (
        <div className="rd-choices">
          <span>In the conversation</span>
          {choices.map((choice) => (
            <button
              className="btn small"
              type="button"
              key={choice}
              aria-pressed={value.document === choice}
              onClick={() => update({ document: choice })}
            >
              {choice}
            </button>
          ))}
        </div>
      ) : null}
      <div className="rd-fields-heading">
        <h3>
          <Tag />
          Required fields
        </h3>
        <button
          className="text-btn"
          type="button"
          disabled={value.fields.length >= 5}
          onClick={() => update({ fields: [...value.fields, { label: "", kind: "" }] })}
        >
          <FilePlus2 />
          Add field
        </button>
      </div>
      {reading.fields.length > 5 ? (
        <p className="rd-warning">
          The note mentions more than five fields. Review the complete list before choosing the
          supported set.
        </p>
      ) : null}
      <div className="rd-field-labels" aria-hidden="true">
        <span>Field name</span>
        <span>Type</span>
      </div>
      {value.fields.map((f, i) => (
        <div className="rd-field-row" key={i}>
          <input
            aria-label={"Field " + (i + 1) + " name"}
            value={f.label}
            maxLength={64}
            placeholder="Name of field"
            onChange={(e) => changeField(i, { label: e.target.value })}
          />
          <select
            aria-label={"Field " + (i + 1) + " type"}
            value={f.kind}
            onChange={(e) => changeField(i, { kind: e.target.value as Scalar | "" })}
          >
            <option value="">Choose…</option>
            <option value="text">Text</option>
            <option value="date">Date</option>
            <option value="integer">Integer</option>
            <option value="boolean">Boolean</option>
          </select>
          <button
            className="icon-button"
            disabled={value.fields.length < 2}
            type="button"
            aria-label={"Remove field " + (i + 1)}
            onClick={() => update({ fields: value.fields.filter((_, index) => index !== i) })}
          >
            <Minus />
          </button>
        </div>
      ))}
      <label className="kg-field">
        Supplier relationship
        <input
          value={value.link}
          maxLength={64}
          placeholder="e.g. issued for"
          onChange={(e) => update({ link: e.target.value })}
        />
      </label>
      <p className="rd-inherited">
        <Check />
        Purchasing already checks expiry, supplier, material and site.
      </p>
    </fieldset>
  );
}
