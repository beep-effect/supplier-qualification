import { useLayoutEffect, useRef, useState } from "react";

// Keep the touch keyboard closed until the visitor chooses to type.
export const touchAssistant = () =>
  window.matchMedia("(max-width: 919px) and (pointer: coarse)").matches;

/** The assistant is a side panel on desktop and covers the workspace below 920px. */
export function useLineageFocus(wide: boolean, chat: boolean) {
  const section = useRef<HTMLElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const [viewport] = useState(() => window.matchMedia("(max-width: 919px)"));
  const [compact, setCompact] = useState(viewport.matches);
  const overlay = compact && chat;
  useLayoutEffect(() => {
    const sync = () => setCompact(viewport.matches);
    viewport.addEventListener("change", sync);
    return () => viewport.removeEventListener("change", sync);
  }, [viewport]);

  useLayoutEffect(() => {
    // Include the app bar and footer as well as siblings within the workspace.
    // Leave already inert elements alone when nested layers open or close.
    let layer: HTMLElement | null = overlay ? dock.current : wide ? section.current : null;
    const changed: HTMLElement[] = [];
    while (layer?.parentElement && layer.id !== "root") {
      for (const sibling of layer.parentElement.children) {
        if (sibling !== layer && sibling instanceof HTMLElement &&
            !(sibling instanceof HTMLDialogElement) && !sibling.inert) {
          sibling.inert = true;
          changed.push(sibling);
        }
      }
      layer = layer.parentElement;
    }
    return () => {
      for (const sibling of changed) sibling.inert = false;
    };
  }, [overlay, wide]);

  useLayoutEffect(() => {
    if (
      chat &&
      !document.querySelector("dialog[open]") &&
      (!wasOpen.current || (overlay && !dock.current?.contains(document.activeElement)))
    ) {
      dock.current?.querySelector<HTMLElement>(touchAssistant() ? ".ln-assist-head button" : "input")
        ?.focus({ preventScroll: true });
    } else if (!chat && wasOpen.current &&
        (document.activeElement === document.body || dock.current?.contains(document.activeElement))) {
      trigger.current?.focus();
    }
    wasOpen.current = chat;
  }, [chat, overlay]);

  return { section, dock, trigger, overlay, compact };
}
