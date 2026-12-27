// Decides which of a session's tabs answers the terminal queries in the output (object,
// ADR 076). Every tab is a terminal and answers each query it parses, but the program asked
// once: a second answer reaches it, or the shell after it, as typed text.
import { QueryFilter } from './query-filter';

/** Follows one session's tabs, by socket `T`; one tab is sent the queries, the others not. */
export class AnsweringTab<T> {
  /** The tabs, the one last opened or typed in at the end: it answers. */
  private readonly tabs = new Map<T, QueryFilter>();
  private answering: T | undefined;

  /** @param send - Sends one tab the start of a query it was not sent so far. */
  constructor(private readonly send: (tab: T, data: string) => void) {}

  /** Whether any tab is there to answer. */
  get present(): boolean {
    return this.answering !== undefined;
  }

  /** Whether `client` is the tab that answers. */
  answers(client: T): boolean {
    return client === this.answering;
  }

  /** A tab joined. It answers: it may be a reconnect whose old socket is not closed yet. */
  add(tab: T): void {
    this.tabs.set(tab, new QueryFilter());
    this.answering = tab;
  }

  /** The user typed in `tab`, so what they start there is answered there. */
  used(tab: T): void {
    const filter = this.tabs.get(tab);
    if (!filter || tab === this.answering) return;
    this.tabs.delete(tab);
    this.tabs.set(tab, filter);
    this.promote(tab, filter);
  }

  /** `tab` closed; if it answered, the one used before it does from here on. */
  remove(tab: T): void {
    this.tabs.delete(tab);
    if (tab !== this.answering) return;
    this.answering = undefined;
    const last = [...this.tabs].at(-1);
    if (last) this.promote(...last);
  }

  /** The part of the output chunk `data` to send to `client`. */
  view(client: T, data: string): string {
    if (client === this.answering) return data;
    return this.tabs.get(client)?.push(data) ?? data;
  }

  private promote(tab: T, filter: QueryFilter): void {
    this.answering = tab;
    const held = filter.release();
    if (held) this.send(tab, held);
  }
}
