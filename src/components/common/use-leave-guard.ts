"use client";

import { useEffect } from "react";

export interface LinkInfo {
  href: string;
  target: string;
  download: boolean;
}

export interface ClickInfo {
  button: number;
  defaultPrevented: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}

/**
 * Whether a click on a link leaves the current page for another page of the
 * app: a plain left click on a link to this origin with a different pathname
 * (a new tab, a download, a modifier key or a query-only change stays). Pure.
 */
export function isLeavingLink(link: LinkInfo | null, click: ClickInfo, here: string): boolean {
  if (!link || link.target === "_blank" || link.download) return false;
  if (click.defaultPrevented || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey) return false;
  const to = new URL(link.href, here);
  const from = new URL(here);
  return to.origin === from.origin && to.pathname !== from.pathname;
}

/**
 * While `dirty`, the browser asks before a reload or tab close (it doesn't for
 * the app's own links, which navigate in the browser), and `message` is asked
 * in a confirm before a link to another page of the app is followed.
 */
export function useLeaveGuard(dirty: boolean, message: string) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      const link = a && { href: a.href, target: a.target, download: a.hasAttribute("download") };
      if (isLeavingLink(link, e, window.location.href) && !window.confirm(message)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", click, true);
    };
  }, [dirty, message]);
}
