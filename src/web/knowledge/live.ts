import { useCallback, useEffect, useRef, useState } from "react";
import type { KnowledgeState } from "../../contract/knowledge.ts";
import type { Desk } from "../../contract/desk.ts";
import { api, RequestError } from "../api.ts";

type Connection = "Connecting" | "Live" | "Reconnecting" | "Paused" | "Changed";

export function interruption(status: Connection) {
  if (status === "Paused") return "Connection lost";
  if (status === "Changed") return "Session changed";
  return undefined;
}

/** Reconnect with an authoritative snapshot. A cursor can invalidate data but never supplies facts. */
export function useLive(company: string, person: string, onDesk: (desk: Desk) => void) {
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
    const channel = new EventSource("./api/knowledge/stream");
    function stop() {
      channel.close();
      ticket.current++;
      alive.current = false;
    }
    channel.onmessage = () => {
      if (stale) return;
      void refresh().catch((error: unknown) => {
        if (!stale) {
          setState(undefined);
          setStatus(error instanceof RequestError && error.code === "StaleSession" ? "Changed" : "Paused");
          stop();
        }
      });
    };
    channel.addEventListener("reset", () => {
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
          const next = await api<KnowledgeState>("knowledge");
          if (disposed) return;
          onDesk(next.desk);
          setConnection((x) => x + 1);
        } catch {
          if (disposed) return;
          if (remaining > 0) timer = setTimeout(() => void reconnect(remaining - 1), 150);
          else setStatus("Changed");
        }
      };
      timer = setTimeout(() => void reconnect(3), 80);
    });
    channel.onerror = () => {
      if (stale) return;
      if (channel.readyState === EventSource.CLOSED) {
        setState(undefined);
        setStatus("Paused");
        stop();
      } else setStatus("Reconnecting");
    };
    return () => {
      disposed = true;
      stale = true;
      clearTimeout(timer);
      stop();
    };
  }, [connection, refresh]);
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
