/**
 * Knowledge and Lineage alternate in the same page slot. A proxy can take
 * several seconds to tell the Worker a disconnected tab is gone. Reuse one
 * stream across short visits to other pages without retaining any records.
 */
export class CursorFeed {
  private current?: EventSource;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly connect: () => EventSource) {}

  open() {
    clearTimeout(this.timer);
    if (this.current && this.current.readyState !== this.current.CLOSED) return this.current;
    const channel = this.connect();
    this.current = channel;
    // A reset can also arrive between pages, when there is no React listener.
    channel.addEventListener("reset", () => this.close(channel), { once: true });
    return channel;
  }

  idle(channel: EventSource) {
    if (channel !== this.current) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.close(channel), 15_000);
  }

  close(channel = this.current) {
    if (!channel || this.current !== channel) return;
    clearTimeout(this.timer);
    this.current = undefined;
    channel.close();
  }
}
