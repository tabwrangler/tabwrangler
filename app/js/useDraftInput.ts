import { useEffect, useRef, useState } from "react";

/**
 * Manages a number input's editing lifecycle so the user can freely edit the raw text (including
 * clearing the field) without the reactive value clobbering the input mid-edit. The committed value
 * is written on blur, on Enter, or after the user stops typing for `commitDelay` ms.
 *
 * A cleared field commits 0, or with `revertWhenEmpty` is left alone while typing and goes back to
 * `value` on blur or Enter, for settings where 0 is a drastic choice to make by deleting text.
 */
export default function useDraftInput(
  value: number,
  onCommit: (value: number) => boolean | void,
  {
    commitDelay = 1000,
    revertWhenEmpty = false,
  }: { commitDelay?: number; revertWhenEmpty?: boolean } = {},
) {
  const [draft, setDraft] = useState<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timeoutRef.current != null) clearTimeout(timeoutRef.current);
    },
    [],
  );

  function commit(raw: string | null, { finished }: { finished: boolean }) {
    if (timeoutRef.current != null) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    const isEmpty = raw == null || raw.trim() === "";
    if (revertWhenEmpty && isEmpty) {
      if (finished) setDraft(null);
      return;
    }
    const parsed = Math.max(0, parseInt(raw ?? "") || 0);
    if (draft !== null && parsed !== value) {
      if (onCommit(parsed) === false) return;
    }
    setDraft(null);
  }

  return {
    onBlur() {
      commit(draft, { finished: true });
    },
    onChange(e: React.ChangeEvent<HTMLInputElement>) {
      const raw = e.target.value;
      setDraft(raw);
      if (timeoutRef.current != null) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => commit(raw, { finished: false }), commitDelay);
    },
    onFocus(e: React.FocusEvent<HTMLInputElement>) {
      setDraft(String(value));
      e.target.select();
    },
    // Commit before Enter submits the input's form, which would otherwise see the old value.
    onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
      if (e.key === "Enter") commit(draft, { finished: true });
    },
    value: draft ?? String(value),
  };
}
