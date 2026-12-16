import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight,
  BadgeHelp,
  CheckCircle2,
  CircleAlert,
  Factory,
  History,
  Network,
  Workflow,
  Waypoints,
  Plus,
  RefreshCcw,
  ShoppingCart,
  X,
} from "lucide-react";
import { companies, people, roles, type Desk } from "../contract/desk.ts";
import type { Tenant } from "../contract/model.ts";
import type { Role } from "../contract/operation.ts";
import { api, RequestError } from "./api.ts";
import {AgentBoundary,AgentSettings} from "./agents.tsx";
import { Model } from "./model.tsx";
import { Purchasing } from "./purchasing.tsx";
import { Log } from "./log.tsx";
import { Knowledge } from "./knowledge/workspace.tsx";
import { CursorBoundary } from "./knowledge/live.ts";
import { Lineage } from "./lineage/workspace.tsx";
import type { Page, Surface } from "./surface.ts";
import { Dropdown, Guidance, Modal } from "./ui.tsx";
import { destination, first, fragment } from "./location.ts";

const tabs = [
  ["knowledge", "Knowledge", Waypoints],
  ["model", "Ontology", Network],
  ["orders", "Purchasing", ShoppingCart],
  ["lineage", "Lineage", Workflow],
  ["log", "Decision log", History],
] as const;
type Sandbox = {expiresAt: number; prepared: boolean; source:"example"|"confirmed"};
type SessionDesk = Desk & { sandbox?: Sandbox };
function App({ host }: { host?: HTMLElement }) {
  const Workspace = host ? "section" : "main";
  const [desk, setDesk] = useState<Desk>();
  const [sandbox,setSandbox] = useState<Sandbox>();
  const [expired,setExpired] = useState(false);
  const [needsMember, setNeedsMember] = useState(false);
  const [existingGuest, setExistingGuest] = useState(false);
  function receive(current: SessionDesk) {
    setDesk(current);
    setSandbox(current.sandbox);
    setExpired(false);
    setNeedsMember(false);
    setExistingGuest(false);
  }
  useEffect(()=>{
    if (!sandbox) return;
    const expire = () => setExpired(true);
    const check = () => { if (Date.now() >= sandbox.expiresAt) expire(); };
    const timer = setTimeout(expire, Math.max(0,sandbox.expiresAt-Date.now()));
    window.addEventListener("pageshow",check);
    document.addEventListener("visibilitychange",check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pageshow",check);
      document.removeEventListener("visibilitychange",check);
    };
  },[sandbox]);
  const [initial] = useState(() => destination(location.hash));
  const [selected, setSelected] = useState(initial.id);
  const [ref, setRef] = useState(initial.choice);
  const [busy, setBusy] = useState(false);
  const beforeAction = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (busy) return;
    const prior = beforeAction.current;
    beforeAction.current = null;
    if (prior && document.activeElement === document.body) {
      if (prior.isConnected) prior.focus({ preventScroll: true });
      if (document.activeElement === document.body) document.getElementById("workspace")?.focus({preventScroll:true});
    }
  }, [busy]);
  const [problem, setProblem] = useState<string>();
  const [page, setPage] = useState<Page>(initial.page);
  const [dialog, setDialog] = useState<"help" | "new" | "example">();
  const [runId, setRunId] = useState(0);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    const active = document.activeElement;
    beforeAction.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setProblem(undefined);
    setBusy(true);
    try {
      await work();
    } catch (e) {
      if (e instanceof RequestError && (e.status === 401 || e.status === 403) &&
          (e.code === "SignInRequired" || (!e.code && (!desk || sandbox?.source === "confirmed")))) {
        setDesk(undefined);
        setSandbox(undefined);
        setExpired(false);
        setExistingGuest(false);
        setNeedsMember(true);
        if (needsMember) setProblem("Sign in with the account that opened this import, then try again.");
        setDialog(undefined);
        return;
      }
      if (e instanceof RequestError && e.code === "ExerciseExpired") {
        setNeedsMember(false);
        setExpired(true);
        return;
      }
      setProblem(
        e instanceof RequestError
          ? [e.message, ...e.issues].join(" ")
          : "The desk could not finish. Refresh to check your work.",
      );
      window.scrollTo({ top: 0 });
    } finally {
      setBusy(false);
    }
  }
  async function reload() {
    const current=await api<SessionDesk>("desk");
    receive(current);
    if (!desk && !location.hash) go(current.sandbox?.prepared ? "lineage" : "model", first, undefined, true);
  }
  useEffect(() => {
    void run(reload);
    const followHash = () => {
      if (host && !host.isConnected) return;
      if (location.hash === "#workspace") return;
      const next = destination(location.hash);
      setDialog(undefined);
      go(next.page, next.id, next.choice, true);
    };
    window.addEventListener("hashchange", followHash);
    host?.addEventListener("qualification:open", followHash);
    return () => {
      window.removeEventListener("hashchange", followHash);
      host?.removeEventListener("qualification:open", followHash);
    };
  }, []);
  function go(next: Page, id = selected, choice?: string, replace = false) {
    if (host && !host.isConnected) return;
    const hash = fragment(next, id, choice);
    if (location.hash !== hash) {
      if (replace) window.history.replaceState(null, "", hash);
      else window.history.pushState(null, "", hash);
    }
    setPage(next);
    setSelected(id);
    setRef(choice);
    setProblem(undefined);
    if (host) {
      host.scrollTo({ top: 0 });
      host.dispatchEvent(new Event("qualification:navigate", { bubbles: true }));
    } else window.scrollTo({ top: 0 });
  }
  function switchTo(tenant: Tenant, role: Role, next: Page, id = selected) {
    void run(async () => {
      const current = await api<SessionDesk>("demo/session", { tenant, role });
      receive(current);
      go(next, id);
    });
  }
  function fresh() {
    void run(async () => {
      receive(await api<SessionDesk>("demo/new", {}));
      setDialog(undefined);
      setRunId((n) => n + 1);
      go(page === "knowledge" ? "knowledge" : "model", first);
    });
  }
  function example(){
    void run(async()=>{
      receive(await api<SessionDesk>("demo/example",{}));
      setDialog(undefined);
      setRunId(n=>n+1);
      go("lineage",first);
    });
  }
  function reopen() {
    void run(async () => {
      try {
        await reload();
      } catch (error) {
        // The clock can run out before the browser drops its cookie. A 410 desk
        // response clears it. Retry only this read, once, after an explicit click.
        if (!(error instanceof RequestError && error.code === "ExerciseExpired")) throw error;
        await reload();
      }
      setDialog(undefined);
      setRunId((n) => n + 1);
      go("lineage", first);
    });
  }
  if (needsMember && !expired) return (
    <ExerciseChoice
      busy={busy}
      problem={problem}
      existingGuest={existingGuest}
      resume={() => void run(reload)}
      guest={() => void run(async () => {
        let current: SessionDesk;
        try {
          current = existingGuest
            ? await api<SessionDesk>("desk")
            : await api<SessionDesk>("guest", {});
        } catch (error) {
          // Another tab may have opened a guest exercise since this choice was displayed.
          // Never start a replacement on a conflict. Offer to read the current one.
          if (error instanceof RequestError && error.status === 409) {
            setExistingGuest(true);
            return;
          }
          throw error;
        }
        if (current.sandbox?.source !== "example") throw new RequestError("Refresh to check the current exercise.");
        receive(current);
        setRunId((n) => n + 1);
        go("lineage", first, undefined, true);
      })}
    />
  );
  if (expired) return <div className="loading" role="status">
    <h1>This exercise has ended</h1>
    <p>The temporary records are no longer available. Your inventory is unchanged.</p>
    {problem ? <p role="alert">{problem}</p> : null}
    <button className="btn primary" disabled={busy} onClick={reopen}>Open a new example</button>
  </div>;
  if (!desk)
    return (
      <div className="loading" role="status">
        {problem ?? "Opening the purchasing desk…"}
        {problem ? (
          <button className="btn" onClick={() => void run(reload)}>
            Retry
          </button>
        ) : null}
      </div>
    );
  const { tenant, role } = desk.actor;
  const s: Surface = {
    desk,
    selected,
    busy,
    go,
    compare: () =>
      switchTo(tenant === "morrow" ? "juniper" : "morrow", "buyer", "orders", selected),
    change: (role, next, id) => switchTo(tenant, role, next, id),
    run,
    reload,
  };
  const screenKey = [
    runId,
    page,
    tenant,
    role,
    page === "knowledge"||page==="lineage" ? "live" : desk.contract.revision,
    page === "orders" ? selected : "",
    page === "knowledge" ? ref : "",
  ].join("-");
  return (
    <>
      {!host && <a className="skip" href="#workspace" onClick={(event) => {
        event.preventDefault();
        document.getElementById("workspace")?.focus();
      }}>
        Skip to workspace
      </a>}
      <header className="app-bar">
        <div className="bar-width">
          <div className="brand-group">
            {!host && <div className="brand">
              <img src="./mark.svg" alt="" width="32" height="32" />
              Purchasing desk
            </div>}
            {host ? <span className="exercise-label">{sandbox?.source === "confirmed" ? "Confirmed import" : "Fictional example"}</span> : <span className="separator" />}
            <Dropdown
              label="Company"
              disabled={busy}
              choices={companies}
              value={tenant}
              change={(t) => switchTo(t, role, page)}
            >
              <Factory />
              {companies[tenant]}
            </Dropdown>
          </div>
          {!host && <nav aria-label="Workspace">
            {tabs.map(([key, label, Icon]) => (
              <button
                key={key}
                aria-current={page === key ? "page" : undefined}
                onClick={() => go(key)}
              >
                <Icon />
                {label}
              </button>
            ))}
          </nav>}
          <div className="profile">
            <button
              aria-label="How to run the demo"
              className="icon-button"
              onClick={() => setDialog("help")}
            >
              <BadgeHelp />
            </button>
            <Dropdown
              label="Demo role"
              disabled={busy}
              choices={roles}
              value={role}
              change={(r) => switchTo(tenant, r, page)}
            >
              <span className="avatar">
                {people[role]
                  .split(" ")
                  .map((x) => x[0])
                  .join("")}
              </span>
              <span className="user">
                <b>{people[role]}</b>
                <small>{roles[role]}</small>
              </span>
            </Dropdown>
          </div>
        </div>
      </header>
      <AgentBoundary key={[runId,tenant,role].join("-")} status={desk.agent}>
      <CursorBoundary>
      <Workspace id="workspace" className="page-width" tabIndex={-1} aria-busy={busy}>
        {problem ? (
          <div role="alert" className="alert">
            <CircleAlert />
            <div>{problem}</div>
            <button className="btn small" onClick={() => void run(reload)}>
              <RefreshCcw />
              Refresh
            </button>
            <button
              aria-label="Dismiss error"
              className="icon-button"
              onClick={() => setProblem(undefined)}
            >
              <X />
            </button>
          </div>
        ) : null}
        <div key={screenKey}>
          {page === "knowledge" ? (
            <Knowledge s={s} onDesk={setDesk} initialApproval={ref} />
          ) : page==="lineage"?(
            <Lineage s={s} onDesk={setDesk} example={()=>setDialog("example")}/>
          ) : page === "model" ? (
            <Model s={s} />
          ) : page === "orders" ? (
            <Purchasing s={s} />
          ) : (
            <Log s={s} selectedRef={ref} />
          )}
        </div>
      </Workspace>
      </CursorBoundary>
      <footer className="page-width">
        {desk.agent?<AgentSettings status={desk.agent}/>:null}
        <div className="caption">
          <CheckCircle2 />
          {sandbox ? <>Sandbox until {new Date(sandbox.expiresAt).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})}</> : "Local sandbox"}
          <i /> {sandbox?.source==="confirmed"?"Confirmed sample":"Fictional data"} <i /> Simulated roles
        </div>
        <div className="actions">
          <button className="text-btn" disabled={busy} onClick={()=>setDialog("example")}>
            <Workflow/> Prepared example
          </button>
          <button className="text-btn" disabled={busy} onClick={() => void run(reload)}>
            <RefreshCcw />
            Refresh
          </button>
          <button className="text-btn" onClick={() => setDialog("new")}>
            <Plus />
            New exercise
          </button>
        </div>
      </footer>
      </AgentBoundary>
      {dialog === "help" ? (
        <Modal title="Run the supplier example" close={() => setDialog(undefined)}>
          <Guidance installed={!!desk.policy} />
        </Modal>
      ) : null}
      {dialog==="example"?(
        <Modal title="Open the prepared example?" close={()=>setDialog(undefined)}>
          <p>Open a temporary exercise with a sample import, an installed rule and a refusal from Purchasing. {sandbox?"This replaces the exercise in this browser. Your inventory stays unchanged.":"A saved exercise stays on disk. This browser will leave its current exercise."}</p>
          <div className="actions separate"><button className="btn" onClick={()=>setDialog(undefined)}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={example}>Open example</button></div>
        </Modal>
      ):null}
      {dialog === "new" ? (
        <Modal title="Start a new exercise?" close={() => setDialog(undefined)}>
          <p>
            {sandbox?"Start with fictional requests and no rule installed at Morrow Foods. This replaces the exercise in this browser. Your inventory stays unchanged.":"A new local file opens with the original fictional requests. Saved files stay on disk. A temporary example only lasts for this session."}
          </p>
          <div className="actions separate">
            <button className="btn" onClick={() => setDialog(undefined)}>
              Cancel
            </button>
            <button className="btn primary" disabled={busy} onClick={fresh}>
              Start fresh
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
function ExerciseChoice({busy, problem, resume, guest, existingGuest}: {
  busy: boolean;
  problem?: string;
  existingGuest: boolean;
  resume: () => void;
  guest: () => void;
}) {
  const [signingIn, setSigningIn] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const returning = () => setSigningIn(true);
  return (
    <section className="exercise-choice" aria-busy={busy} aria-labelledby="choice-title">
      <div className="brand"><img src={new URL("./mark.svg", import.meta.url).href} alt="" width="32" height="32" /> Purchasing desk</div>
      <h1 id="choice-title" ref={heading} tabIndex={-1}>Choose an exercise</h1>
      {!existingGuest ? <>
      <p>To continue with your saved import, sign in with the account that opened it. Then return to this tab.</p>
      <div className="actions">
        <a href="/" className="btn primary" target="_blank" rel="noopener noreferrer" title="Open Inventory in a new tab"
          onClick={returning} onAuxClick={returning} onContextMenu={returning}>
          Sign in <ArrowUpRight aria-hidden="true" />
        </a>
        {signingIn ? <button className="btn" disabled={busy} onClick={resume}>Reopen saved exercise</button> : null}
      </div>
      <hr />
      <p>Try Purchasing without an account. A fictional example replaces this browser’s temporary exercise. Your saved inventory stays unchanged.</p>
      </> : <p role="status">Another tab has already opened a fictional example in this browser. You can continue that exercise here.</p>}
      <button className="btn" disabled={busy} onClick={guest}
        data-agent-confirm={existingGuest ? undefined : "Replace the current exercise in this browser with a fictional example"}>
        {existingGuest ? "Open current example" : "Start a fictional example"}
      </button>
      {busy ? <p role="status">Opening Purchasing…</p> : null}
      {problem ? <p role="alert">{problem}</p> : null}
    </section>
  );
}
// Loading this module inside Inventory must never mount into Inventory's own root.
const standalone = document.querySelector<HTMLElement>("[data-purchasing-desk]");
if (standalone) createRoot(standalone).render(<App />);

/** Inventory owns the outer page, navigation, account menu and theme. */
export function registerWorkspace() {
  if (customElements.get("supplier-qualification")) return;
  customElements.define("supplier-qualification", class extends HTMLElement {
    #root?: ReturnType<typeof createRoot>;
    connectedCallback() {
      if (this.#root) return;
      this.#root = createRoot(this);
      this.#root.render(<App host={this} />);
    }
    disconnectedCallback() {
      // A move within the same render pass leaves the active exercise intact.
      queueMicrotask(() => {
        if (this.isConnected) return;
        this.#root?.unmount();
        this.#root = undefined;
      });
    }
  });
}
