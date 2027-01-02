// Derived from coder/ghostty-web lib/event-emitter.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// A typed event source (object): each xterm-style `onX` event is one emitter's `event`
// (ADR 061).

import { type Disposable, toDisposable } from './lifecycle/disposable-store';

/** An xterm-style `onX` event: subscribe a listener, dispose the result to unsubscribe. */
export type IEvent<T> = (listener: (arg: T) => void) => Disposable;

/** One event's listeners, called in subscription order. */
export class EventEmitter<T> implements Disposable {
  private listeners: Array<(arg: T) => void> = [];

  /** Calls every listener subscribed now, also when one of them unsubscribes meanwhile. */
  fire(arg: T): void {
    for (const listener of [...this.listeners]) listener(arg);
  }

  /** Subscribes a listener; the returned disposable removes that one subscription. */
  readonly event: IEvent<T> = (listener) => {
    this.listeners.push(listener);
    return toDisposable(() => {
      const index = this.listeners.indexOf(listener);
      if (index >= 0) this.listeners.splice(index, 1);
    });
  };

  /** Drops every listener, for the owner's own `dispose`. */
  dispose(): void {
    this.listeners = [];
  }
}
