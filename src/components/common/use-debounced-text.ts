"use client";

import { useEffect, useRef, useState } from "react";

/** Whether the text in a filter box differs from the text last pushed to the URL (spaces around it don't count). Pure. */
export function shouldPush(text: string, pushed: string): boolean {
  return text.trim() !== pushed.trim();
}

/**
 * The text of a filter box that updates the URL `delayMs` after the last
 * keystroke. `push` gets the trimmed text; it is read through a ref, so a new
 * function or props object on each render doesn't restart the timer.
 * `committed()` is the text last pushed, for the other controls of the toolbar;
 * `reset()` empties the box without a push (the caller clears the URL itself).
 */
export function useDebouncedText(initial: string, push: (trimmed: string) => void, delayMs = 300) {
  const [text, setText] = useState(initial);
  const pushed = useRef(initial.trim());
  const latest = useRef(push);
  useEffect(() => {
    latest.current = push;
  });
  useEffect(() => {
    if (!shouldPush(text, pushed.current)) return;
    const t = setTimeout(() => {
      pushed.current = text.trim();
      latest.current(pushed.current);
    }, delayMs);
    return () => clearTimeout(t);
  }, [text, delayMs]);
  return {
    text,
    setText,
    committed: () => pushed.current,
    reset: () => {
      pushed.current = "";
      setText("");
    },
  };
}
