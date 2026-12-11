"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

export interface AutocompleteOption {
  /** The value written into the field when the option is picked. */
  value: string;
  /** Optional secondary text shown under the value (e.g. a country). */
  hint?: string;
  /** Groups options under a heading in the dropdown. */
  group?: string;
}

/**
 * A text input with a suggestion dropdown. Typing is never blocked: the input always holds
 * whatever the user wrote, and the dropdown only offers matching suggestions to click.
 *
 * Keyboard: ArrowDown/ArrowUp move the highlighted option, Enter picks it, Escape closes
 * the dropdown, Tab closes it and keeps what was typed.
 */
export function Autocomplete({
  value,
  onChange,
  options,
  id,
  placeholder,
  required,
  maxLength,
  disabled,
  className,
  emptyLabel,
  onKeyDown,
}: {
  value: string;
  onChange: (value: string) => void;
  options: AutocompleteOption[];
  id?: string;
  placeholder?: string;
  required?: boolean;
  maxLength?: number;
  disabled?: boolean;
  className?: string;
  emptyLabel?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const inputId = useId();

  const query = value.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!query) return options;
    const starts: AutocompleteOption[] = [];
    const contains: AutocompleteOption[] = [];
    for (const o of options) {
      const v = o.value.toLowerCase();
      if (v.startsWith(query)) starts.push(o);
      else if (v.includes(query)) contains.push(o);
    }
    return [...starts, ...contains];
  }, [options, query]);

  // The highlighted option is clamped to the current matches rather than reset in an effect,
  // so the dropdown never points at an option that is no longer listed.
  const active = highlight >= 0 && highlight < matches.length ? highlight : -1;

  // Close when the user clicks away from the field.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function pick(option: AutocompleteOption) {
    onChange(option.value);
    setOpen(false);
    setHighlight(-1);
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setHighlight((h) => (matches.length ? (h + 1) % matches.length : -1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => (matches.length ? (h - 1 + matches.length) % matches.length : -1));
      return;
    }
    if (e.key === "Enter") {
      // Only intercept Enter when an option is highlighted, so the form can still submit.
      if (open && active >= 0) {
        e.preventDefault();
        pick(matches[active]);
      }
      return;
    }
    if (e.key === "Escape") {
      if (open) {
        e.stopPropagation();
        setOpen(false);
        setHighlight(-1);
      }
      return;
    }
    if (e.key === "Tab" && open) {
      setOpen(false);
      setHighlight(-1);
    }
  }

  const showPanel = open && matches.length > 0;

  // Group consecutive options that share a group name. The result is a flat list of rows so
  // that every <li> in the listbox is a sibling: an <li> may never contain another <li>.
  // Each option row carries its own index among the options only, so that the keyboard
  // highlight maps to the same order the options are listed in.
  type Row = { kind: "header"; group: string } | { kind: "option"; option: AutocompleteOption; index: number };
  const rows = useMemo(() => {
    const out: Row[] = [];
    let current: string | undefined;
    let index = 0;
    for (const o of matches) {
      if (o.group !== current) {
        current = o.group;
        if (current) out.push({ kind: "header", group: current });
      }
      out.push({ kind: "option", option: o, index });
      index += 1;
    }
    return out;
  }, [matches]);

  return (
    <div ref={rootRef} className="relative">
      <input
        id={id ?? inputId}
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={showPanel}
        aria-controls={showPanel ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        required={required}
        maxLength={maxLength}
        disabled={disabled}
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setHighlight(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        className={className}
      />
      {showPanel && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-md border border-(--te-line) bg-(--te-linen-card) p-1 text-(--te-ink) shadow-lg"
        >
          {rows.map((row, rowIndex) => {
            if (row.kind === "header") {
              return (
                <li
                  key={`h-${row.group}-${rowIndex}`}
                  role="presentation"
                  className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-(--te-muted)"
                >
                  {row.group}
                </li>
              );
            }
            const o = row.option;
            const idx = row.index;
            const isActive = idx === active;
            return (
              <li key={o.value} role="presentation">
                <button
                  type="button"
                  id={`${listId}-${idx}`}
                  role="option"
                  aria-selected={isActive}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHighlight(idx)}
                  onClick={() => pick(o)}
                  className={`flex w-full items-baseline justify-between gap-2 rounded px-2 py-1.5 text-left text-sm ${
                    isActive ? "bg-(--te-card-border) text-(--te-ink)" : "text-(--te-ink-soft)"
                  }`}
                >
                  <span className="truncate">{o.value}</span>
                  {o.hint && <span className="shrink-0 text-xs text-(--te-muted)">{o.hint}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {open && !matches.length && emptyLabel && (
        <div className="absolute z-20 mt-1 w-full rounded-md border border-(--te-line) bg-(--te-linen-card) px-2 py-1.5 text-sm text-(--te-muted) shadow-lg">
          {emptyLabel}
        </div>
      )}
    </div>
  );
}
