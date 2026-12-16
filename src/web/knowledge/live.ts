import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { KnowledgeState } from "../../contract/knowledge.ts";
import type { Desk } from "../../contract/desk.ts";
import { afterSelection, api, deskEndpoint, RequestError } from "../api.ts";
import { CursorFeed } from "./cursor-feed.ts";

const Feed = createContext<CursorFeed | null>(null);

function useCursorFeed() {
  const feed = useContext(Feed);
  if (!feed) throw new Error("A graph must belong to an exercise.");
  return feed;
}

/** Lives inside the exercise and role boundary. Only a cursor can outlive a page. */
export function CursorBoundary({ children }: { children: ReactNode }) {
  const [feed] = useState(() => new CursorFeed(() => new EventSource(deskEndpoint("knowledge/stream"))));
  useEffect(() => () => feed.close(), [feed]);
  return createElement(Feed.Provider, { value: feed }, children);
}

type Connection = "Connecting" | "Live" | "Reconnecting" | "Paused" | "Changed";

export function interruption(status: Connection) {
  if (status === "Paused") return "Connection lost";
  if (status === "Changed") return "Session changed";
  return undefined;
}

/** Reconnect with an authoritative snapshot. A cursor can invalidate data but never supplies facts. */
export function useLive(company: string, person: string, onDesk: (desk: Desk) => void) {
  const feed = useCursorFeed();
  const [state, setState] = useState<KnowledgeState>();
  const [status, setStatus] = useState<Connection>("Connecting");
  const [connection, setConnection] = useState(0);
  const ticket = useRef(0);
  const alive = useRef(false);
  const refresh = useCallback(async () => {
    const my = ++ticket.current;
    const next = await api<KnowledgeState>("knowledge");
    if (!alive.current || my !== ticket.current) return;
    if (next.desk.actor.tenant !== company || next.desk.actor.person !== person) {
      setState(undefined);
      setStatus("Changed");
      onDesk(next.desk);
      return;
    }
    setState(next);
    onDesk(next.desk);
    setStatus("Live");
  }, [company, person, onDesk]);
  useEffect(() => {
    alive.current = true;
    let stale = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    const channel = feed.open();
    function stop() {
      feed.close(channel);
      ticket.current++;
      alive.current = false;
    }
    const update = () => {
      if (stale) return;
      void refresh().catch((error: unknown) => {
        if (!stale) {
          setState(undefined);
          setStatus(error instanceof RequestError && error.code === "StaleSession" ? "Changed" : "Paused");
          stop();
        }
      });
    };
    const reset = () => {
      if (stale) return;
      stale = true;
      stop();
      setState(undefined);
      setStatus("Connecting");
      // Changing a simulated role rotates the cookie across tabs. Drop the old projection
      // immediately, then read only under the replacement session. Never reuse the old text.
      const reconnect = async (remaining: number) => {
        if (disposed) return;
        try {
          const next = await afterSelection(async () => disposed ? undefined : api<KnowledgeState>("knowledge"));
          if (disposed || !next) return;
          onDesk(next.desk);
          setConnection((x) => x + 1);
        } catch {
          if (disposed) return;
          if (remaining > 0) timer = setTimeout(() => void reconnect(remaining - 1), 150);
          else setStatus("Changed");
        }
      };
      timer = setTimeout(() => void reconnect(3), 80);
    };
    const disconnect = () => {
      if (stale) return;
      if (channel.readyState === EventSource.CLOSED) {
        setState(undefined);
        setStatus("Paused");
        stop();
      } else setStatus("Reconnecting");
    };
    channel.addEventListener("message", update);
    channel.addEventListener("reset", reset);
    channel.addEventListener("error", disconnect);
    // A reused stream may have emitted its initial revision on the previous page.
    // Fetch again with the current browser identity, even if the cursor is unchanged.
    if (channel.readyState === EventSource.OPEN) update();
    return () => {
      disposed = true;
      stale = true;
      clearTimeout(timer);
      channel.removeEventListener("message", update);
      channel.removeEventListener("reset", reset);
      channel.removeEventListener("error", disconnect);
      ticket.current++;
      alive.current = false;
      feed.idle(channel);
    };
  }, [connection, refresh, feed]);
  return {
    state,
    status,
    refresh,
    retry: () => {
      setStatus("Connecting");
      setState(undefined);
      setConnection((x) => x + 1);
    },
  };
}
