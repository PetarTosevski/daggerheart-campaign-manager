"use client";

// The effect editor's forms (plan homebrew, tracer HB11), generated from the descriptor: one renderer per node shape
// (text, number, yes / no, a choice of values, a union with its variant picker, an object's fields, a list with add,
// remove, duplicate and reorder), never one form per step kind. Labels, variants, starting values, summaries and
// messages come from the pure model in src/lib/homebrew/editor; this file only draws them and sends `EditOp`s.
//
// Reorder: Move up / Move down buttons, and Alt+ArrowUp / Alt+ArrowDown on an item's toolbar (focus follows the item).
// List items are keyed by their index: every input is controlled by the draft, so nothing local moves with them.
//
// HB14: a use's fields sit in sections ("When it can be used", "Who it targets", …; layout.ts), the named parts
// (triggers, requirements, gates, targets, conditions, escapes, areas, upgrades) carry a plain help line, and dice sit
// on one compact row (count, die and plus side by side, a fixed number as a plain number field).

import { createContext, useContext, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { BrandButton } from "@/components/brand/buttons";
import type { DraftCheck } from "@/lib/homebrew/editor/check";
import { messagesAt } from "@/lib/homebrew/editor/check";
import { defaultValue, fieldsOf, isStepList, newItem, resolveNode, switchedValue, typeName, variantOf, variantsOf, type FormField, type Variant } from "@/lib/homebrew/editor/form";
import { hasSections, isCompact, namedPart, sectionsFor } from "@/lib/homebrew/editor/layout";
import { canMove, getAt, type Draft, type EditOp } from "@/lib/homebrew/editor/state";
import { stepSummary, summarizeUse } from "@/lib/homebrew/editor/summary";
import { fieldLabel, itemNoun, itemPlace } from "@/lib/homebrew/editor/words";
import type { Path } from "@/lib/homebrew/effect-schema/issues";
import { formatPath } from "@/lib/homebrew/effect-schema/issues";
import type { DescriptorNode } from "@/lib/homebrew/effect-schema/types";

export const input = "min-h-11 w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-[15px] text-[#e6ecea] disabled:opacity-70";
const labelClass = "flex min-w-[10rem] flex-1 flex-col gap-1 text-[14px] text-[#c9d2cf]";
const groupClass = "m-0 flex min-w-0 flex-col gap-3 rounded-[10px] border border-white/10 p-3";
const legendClass = "px-1 text-[14px] font-semibold text-parchment";
const helpClass = "m-0 text-[12px] text-[#9fb0ab]";

interface EditorContextValue {
  draft: Draft;
  check: DraftCheck;
  readOnly: boolean;
  edit: (op: EditOp) => void;
}

const EditorContext = createContext<EditorContextValue | null>(null);

export function EditorProvider({ value, children }: { value: EditorContextValue; children: ReactNode }) {
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

function useEditor(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("Effect editor fields need an EditorProvider.");
  return ctx;
}

/** The messages for one path, with an id for `aria-describedby`. */
function Messages({ id, messages }: { id: string; messages: readonly string[] }) {
  if (messages.length === 0) return null;
  return (
    <p id={id} className="m-0 text-[13px] text-[#f0a8a0]">
      {messages.join(" ")}
    </p>
  );
}

const domId = (prefix: string, path: Path) => `${prefix}-${formatPath(path).replace(/[^\w-]/g, "_") || "root"}`;

/** Whether a node is drawn on one line (text, number, yes / no, a choice of values). */
function isSimple(node: DescriptorNode): boolean {
  const r = resolveNode(node);
  if (r.t === "string" || r.t === "number" || r.t === "boolean" || r.t === "enum" || r.t === "lit") return true;
  if (r.t === "union") return (variantsOf(r) ?? []).every((v) => v.shape === "literal");
  return false;
}

/** One field: its label, its control and its messages, plus Remove for an optional field. */
export function ValueField({ node, path, label, help, fieldKey, onRemove }: { node: DescriptorNode; path: Path; label: string; help?: string; fieldKey?: string; onRemove?: () => void }) {
  const { draft, check, readOnly, edit } = useEditor();
  const value = getAt(draft, path);
  const r = resolveNode(node);
  const messageId = domId("hb-fx-msg", path);
  const messages = messagesAt(check, path);
  const invalid = messages.length > 0;
  const set = (next: unknown) => edit({ op: "set", path, value: next });
  const remove = onRemove && !readOnly ? (
    <BrandButton variant="neutral" size="sm" className="self-start" aria-label={`Remove ${label}`} onClick={onRemove}>
      Remove
    </BrandButton>
  ) : null;
  const partHelp = help || namedPart(typeName(node))?.help;
  const helpLine = partHelp ? <p className={helpClass}>{partHelp}</p> : null;

  if (r.t === "lit") return null;

  if (r.t === "string" || r.t === "number" || r.t === "boolean") {
    const describedBy = invalid ? messageId : undefined;
    const control =
      r.t === "boolean" ? (
        <input type="checkbox" className="h-6 w-6" checked={value === true} disabled={readOnly} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set(e.target.checked)} />
      ) : r.t === "number" ? (
        <input
          className={input}
          type="number"
          inputMode="numeric"
          step={1}
          value={typeof value === "number" ? value : ""}
          readOnly={readOnly}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => set(e.target.value.trim() === "" ? null : Number(e.target.value))}
        />
      ) : fieldKey === "text" ? (
        <textarea className={input} rows={2} value={typeof value === "string" ? value : ""} readOnly={readOnly} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set(e.target.value)} />
      ) : (
        <input className={input} value={typeof value === "string" ? value : ""} readOnly={readOnly} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set(e.target.value)} />
      );
    return (
      <div className="flex min-w-[10rem] flex-1 flex-col gap-1">
        <label className={r.t === "boolean" ? "flex min-h-11 items-center gap-2 text-[14px] text-[#c9d2cf]" : labelClass}>
          {r.t === "boolean" ? control : null}
          {label}
          {r.t === "boolean" ? null : control}
        </label>
        {helpLine}
        <Messages id={messageId} messages={messages} />
        {remove}
      </div>
    );
  }

  if (r.t === "array") return <ListField node={r} path={path} label={label} fieldKey={fieldKey ?? ""} help={help} onRemove={onRemove} />;

  if (r.t === "object") {
    return (
      <fieldset className={groupClass} aria-describedby={invalid ? messageId : undefined}>
        <legend className={legendClass}>{label}</legend>
        {helpLine}
        <Messages id={messageId} messages={messages} />
        {isCompact(typeName(node)) ? <CompactFields node={r} path={path} /> : <ObjectFields node={node} path={path} />}
        {remove}
      </fieldset>
    );
  }

  if (r.t === "union" || r.t === "enum") {
    const variants = variantsOf(r, fieldKey) ?? [];
    const current = variantOf(variants, value);
    const literalOnly = variants.every((v) => v.shape === "literal");
    const select = (
      <select
        className={input}
        value={current?.id ?? ""}
        disabled={readOnly}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? messageId : undefined}
        aria-label={literalOnly ? undefined : `${label}: kind`}
        onChange={(e) => {
          const next = variants.find((v) => v.id === e.target.value);
          if (next) set(switchedValue(value, next));
        }}
      >
        {current === undefined ? <option value="">Choose…</option> : null}
        {variants.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
          </option>
        ))}
      </select>
    );
    if (literalOnly) {
      return (
        <div className="flex min-w-[10rem] flex-1 flex-col gap-1">
          <label className={labelClass}>
            {label}
            {select}
          </label>
          {helpLine}
          <Messages id={messageId} messages={messages} />
          {remove}
        </div>
      );
    }
    return (
      <fieldset className={groupClass}>
        <legend className={legendClass}>{label}</legend>
        {helpLine}
        {select}
        {current?.help ? <p className={helpClass}>{current.help}</p> : null}
        <Messages id={messageId} messages={messages} />
        {current ? <VariantBody variant={current} path={path} label={label} /> : null}
        {remove}
      </fieldset>
    );
  }

  if (r.t === "tuple") {
    return (
      <fieldset className={groupClass}>
        <legend className={legendClass}>{label}</legend>
        {r.of.map((n, i) => (
          <ValueField key={i} node={n} path={[...path, i]} label={`${label} ${i + 1}`} />
        ))}
        {remove}
      </fieldset>
    );
  }

  if (r.t === "record") {
    const keys = value !== null && typeof value === "object" ? Object.keys(value) : [];
    return (
      <fieldset className={groupClass}>
        <legend className={legendClass}>{label}</legend>
        {keys.map((k) => (
          <ValueField key={k} node={r.of} path={[...path, k]} label={fieldLabel(k)} />
        ))}
        {remove}
      </fieldset>
    );
  }

  return null;
}

/** The body of a union's chosen variant: an object's fields, a list, or a single control. */
function VariantBody({ variant, path, label }: { variant: Variant; path: Path; label: string }) {
  if (variant.shape === "object") return <ObjectFields node={variant.node} path={path} />;
  if (variant.shape === "list") return <ValueField node={variant.node} path={path} label={`${label} (list)`} />;
  if (variant.shape === "literal") return null;
  return <ValueField node={variant.node} path={path} label={`${label} value`} />;
}

/** An object's fields: present ones as controls (simple ones side by side), absent optional ones behind "Add". */
export function ObjectFields({ node, path, hide = [] }: { node: DescriptorNode; path: Path; hide?: readonly string[] }) {
  const { draft, readOnly, edit } = useEditor();
  const value = getAt(draft, path);
  const present = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const fields = fieldsOf(node).filter((f) => !hide.includes(f.key));
  const shown = fields.filter((f) => f.key in present);
  const absent = fields.filter((f) => f.optional && !(f.key in present));
  const simple = shown.filter((f) => isSimple(f.node));
  const complex = shown.filter((f) => !isSimple(f.node));
  const render = (f: FormField) => (
    <ValueField
      key={f.key}
      node={f.node}
      path={[...path, f.key]}
      label={f.label}
      help={f.help}
      fieldKey={f.key}
      onRemove={f.optional ? () => edit({ op: "unset", path: [...path, f.key] }) : undefined}
    />
  );
  if (hasSections(typeName(node))) {
    return (
      <>
        {sectionsFor(fields.map((f) => f.key)).map((section) => {
          const own = (f: FormField) => section.keys.includes(f.key);
          const sectionSimple = simple.filter(own);
          const sectionComplex = complex.filter(own);
          const sectionAbsent = absent.filter(own);
          if (sectionSimple.length + sectionComplex.length + (readOnly ? 0 : sectionAbsent.length) === 0) return null;
          return (
            <section key={section.id} className="flex flex-col gap-3 border-t border-white/10 pt-3" aria-label={section.title} data-section={section.id}>
              <h4 className="m-0 text-[13px] font-semibold uppercase tracking-wide text-[#9fb0ab]">{section.title}</h4>
              {sectionSimple.length > 0 ? <div className="flex flex-wrap items-start gap-3">{sectionSimple.map(render)}</div> : null}
              {sectionComplex.map(render)}
              {readOnly || sectionAbsent.length === 0 ? null : <AddField fields={sectionAbsent} path={path} />}
            </section>
          );
        })}
      </>
    );
  }
  return (
    <>
      {simple.length > 0 ? <div className="flex flex-wrap items-start gap-3">{simple.map(render)}</div> : null}
      {complex.map(render)}
      {readOnly || absent.length === 0 ? null : <AddField fields={absent} path={path} />}
    </>
  );
}

/**
 * HB14: an object's fields on one row (dice: "Count", "Die", "Plus"). A field that is a choice of shapes (a number
 * source) shows its kind select and, when the chosen shape has only simple fields (a fixed number), those fields next
 * to it; anything larger falls back to the full form.
 */
function CompactFields({ node, path }: { node: DescriptorNode; path: Path }) {
  const { draft, readOnly, edit } = useEditor();
  const value = getAt(draft, path);
  const present = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const fields = fieldsOf(node);
  const shown = fields.filter((f) => f.key in present);
  const absent = fields.filter((f) => f.optional && !(f.key in present));
  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        {shown.map((f) => {
          const onRemove = f.optional ? () => edit({ op: "unset", path: [...path, f.key] }) : undefined;
          return isSimple(f.node) ? (
            <ValueField key={f.key} node={f.node} path={[...path, f.key]} label={f.label} fieldKey={f.key} onRemove={onRemove} />
          ) : (
            <InlineUnion key={f.key} field={f} path={[...path, f.key]} onRemove={onRemove} />
          );
        })}
      </div>
      {readOnly || absent.length === 0 ? null : <AddField fields={absent} path={path} />}
    </>
  );
}

/** A union field on one row: its kind select, then the chosen shape's simple fields beside it (else its full form). */
function InlineUnion({ field, path, onRemove }: { field: FormField; path: Path; onRemove?: () => void }) {
  const { draft, check, readOnly, edit } = useEditor();
  const value = getAt(draft, path);
  const variants = variantsOf(field.node, field.key);
  const current = variants ? variantOf(variants, value) : undefined;
  const inline = current?.shape === "object" && fieldsOf(current.node).every((f) => isSimple(f.node));
  if (!variants || !current || !inline) return <ValueField node={field.node} path={path} label={field.label} fieldKey={field.key} onRemove={onRemove} />;
  const messageId = domId("hb-fx-msg", path);
  const messages = messagesAt(check, path);
  return (
    <div className="flex min-w-[10rem] flex-1 flex-col gap-1" role="group" aria-label={field.label}>
      <div className="flex flex-wrap items-start gap-2">
        <label className={labelClass}>
          {field.label}
          <select
            className={input}
            value={current.id}
            disabled={readOnly}
            aria-invalid={messages.length > 0 || undefined}
            aria-describedby={messages.length > 0 ? messageId : undefined}
            onChange={(e) => {
              const next = variants.find((v) => v.id === e.target.value);
              if (next) edit({ op: "set", path, value: switchedValue(value, next) });
            }}
          >
            {variants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        {fieldsOf(current.node)
          .filter((f) => f.key in ((value ?? {}) as object))
          .map((f) => (
            <ValueField key={f.key} node={f.node} path={[...path, f.key]} label={f.label} fieldKey={f.key} />
          ))}
      </div>
      <Messages id={messageId} messages={messages} />
      {onRemove && !readOnly ? (
        <BrandButton variant="neutral" size="sm" className="self-start" aria-label={`Remove ${field.label}`} onClick={onRemove}>
          Remove
        </BrandButton>
      ) : null}
    </div>
  );
}

/** "Add a part": a select of the absent optional fields and an Add button. */
function AddField({ fields, path }: { fields: readonly FormField[]; path: Path }) {
  const { edit } = useEditor();
  const [chosen, setChosen] = useState<string>("");
  const id = useId();
  const pick = fields.find((f) => f.key === chosen) ?? fields[0];
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-[13px] text-[#9fb0ab]" htmlFor={id}>
        Add a part
        <select id={id} className={input} value={pick.key} onChange={(e) => setChosen(e.target.value)}>
          {fields.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      <BrandButton
        variant="neutral"
        size="sm"
        aria-label={`Add ${pick.label}`}
        onClick={() => {
          edit({ op: "set", path: [...path, pick.key], value: defaultValue(pick.node) });
          setChosen("");
        }}
      >
        Add
      </BrandButton>
    </div>
  );
}

/** A list: each item with its summary, Move up / down, Duplicate and Remove; Add at the end (with a kind for unions). */
function ListField({ node, path, label, fieldKey, help, onRemove }: { node: Extract<DescriptorNode, { t: "array" }>; path: Path; label: string; fieldKey: string; help?: string; onRemove?: () => void }) {
  const { draft, check, readOnly, edit } = useEditor();
  const items = getAt(draft, path);
  const list = Array.isArray(items) ? items : [];
  const noun = itemNoun(fieldKey);
  const steps = isStepList(node);
  const listRef = useRef<HTMLOListElement>(null);
  const messageId = domId("hb-fx-msg", path);
  const messages = messagesAt(check, path);
  const itemVariants = variantsOf(node.of, fieldKey);
  const literalItems = itemVariants !== null && itemVariants.every((v) => v.shape === "literal");

  const move = (from: number, delta: number) => {
    if (!canMove(from, delta, list.length)) return;
    edit({ op: "move", path, from, to: from + delta });
    const to = from + delta;
    requestAnimationFrame(() => {
      const target = listRef.current?.children[to]?.querySelector<HTMLButtonElement>(`[data-move="${delta < 0 ? "up" : "down"}"]:not([disabled])`) ?? listRef.current?.children[to]?.querySelector<HTMLButtonElement>("[data-move]:not([disabled])");
      target?.focus();
    });
  };

  const onToolbarKey = (index: number) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    e.stopPropagation();
    move(index, e.key === "ArrowUp" ? -1 : 1);
  };

  const titleOf = (item: unknown, i: number): string => {
    if (fieldKey === "uses") {
      const name = (item as { name?: unknown } | null)?.name;
      return `Use ${i + 1}${typeof name === "string" && name ? `: ${name}` : ""}`;
    }
    return `${noun.charAt(0).toUpperCase()}${noun.slice(1)} ${i + 1}`;
  };
  const summaryOf = (item: unknown): string => (fieldKey === "uses" ? summarizeUse(item) : steps ? stepSummary(item) : "");

  return (
    <fieldset className={groupClass} aria-describedby={messages.length ? messageId : undefined}>
      <legend className={legendClass}>{label}</legend>
      {help ? <p className={helpClass}>{help}</p> : null}
      <Messages id={messageId} messages={messages} />
      {list.length === 0 ? <p className={helpClass}>None yet.</p> : null}
      <ol ref={listRef} className="m-0 flex list-none flex-col gap-3 p-0" aria-label={label}>
        {list.map((item, i) => {
          const title = titleOf(item, i);
          const place = itemPlace([...path, i]);
          const summary = summaryOf(item);
          return (
            <li key={i} className="flex flex-col gap-2 rounded-[10px] border border-white/10 bg-black/20 p-3" data-testid={`hb-fx-item-${formatPath([...path, i])}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="m-0 text-[14px] text-parchment">
                  <span className="font-semibold">{title}</span>
                  {summary ? <span className="text-[#c9d2cf]"> · {summary}</span> : null}
                </p>
                {readOnly ? null : (
                  <div role="toolbar" aria-label={`${place}: arrange`} className="flex flex-wrap gap-1" onKeyDown={onToolbarKey(i)}>
                    <BrandButton variant="neutral" size="sm" className="min-w-11" data-move="up" aria-keyshortcuts="Alt+ArrowUp" aria-label={`Move ${place} up`} disabled={!canMove(i, -1, list.length)} onClick={() => move(i, -1)}>
                      Up
                    </BrandButton>
                    <BrandButton variant="neutral" size="sm" className="min-w-11" data-move="down" aria-keyshortcuts="Alt+ArrowDown" aria-label={`Move ${place} down`} disabled={!canMove(i, 1, list.length)} onClick={() => move(i, 1)}>
                      Down
                    </BrandButton>
                    <BrandButton variant="neutral" size="sm" aria-label={`Duplicate ${place}`} onClick={() => edit({ op: "duplicate", path, index: i })}>
                      Duplicate
                    </BrandButton>
                    <BrandButton variant="danger" size="sm" aria-label={`Remove ${place}`} onClick={() => edit({ op: "remove", path, index: i })}>
                      Remove
                    </BrandButton>
                  </div>
                )}
              </div>
              <ItemBody node={node.of} path={[...path, i]} title={title} literal={literalItems} />
            </li>
          );
        })}
      </ol>
      {readOnly ? null : <AddItem node={node} path={path} noun={noun} variants={itemVariants} length={list.length} />}
      {onRemove && !readOnly ? (
        <BrandButton variant="neutral" size="sm" className="self-start" aria-label={`Remove ${label}`} onClick={onRemove}>
          Remove list
        </BrandButton>
      ) : null}
    </fieldset>
  );
}

/** One item's form: an object's fields directly (its kind as a select first, for a union), else one control. */
function ItemBody({ node, path, title, literal }: { node: DescriptorNode; path: Path; title: string; literal: boolean }) {
  const r = resolveNode(node);
  if (r.t === "object") return <ObjectFields node={node} path={path} />;
  if (literal || r.t !== "union") return <ValueField node={node} path={path} label={title} />;
  return <ValueField node={node} path={path} label={`${title} details`} />;
}

/** Add an item at the end: for a list of a union (steps, costs, conditions), pick its kind first. */
function AddItem({ node, path, noun, variants, length }: { node: DescriptorNode; path: Path; noun: string; variants: readonly Variant[] | null; length: number }) {
  const { draft, edit } = useEditor();
  const [chosen, setChosen] = useState<string>("");
  const id = useId();
  const choosable = variants !== null && variants.length > 1;
  const variant = choosable ? (variants.find((v) => v.id === chosen) ?? variants[0]) : undefined;
  return (
    <div className="flex flex-wrap items-end gap-2">
      {choosable ? (
        <label className="flex flex-col gap-1 text-[13px] text-[#9fb0ab]" htmlFor={id}>
          New {noun}
          <select id={id} className={input} value={variant?.id} onChange={(e) => setChosen(e.target.value)}>
            {variants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <BrandButton variant="neutral" size="sm" onClick={() => edit({ op: "insert", path, index: length, item: newItem(node, draft, variant) })}>
        Add {noun}
      </BrandButton>
    </div>
  );
}
