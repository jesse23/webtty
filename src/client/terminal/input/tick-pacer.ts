// webtty (ADR 045, ADR 069), not from upstream.
// The ticks and arrow keys of wheel events on their way to the app (object): spread over
// frames, and held until the app has answered the last ones.

import { Glide, linear, type Pace } from '../glide';

/**
 * How long ticks that went out wait for the app's answer before the next go anyway, in ms:
 * an app may not redraw for a tick (already at its top). (webtty, ADR 069)
 */
export const ANSWER_WAIT_MS = 100;

/**
 * An app whose answers take this long on average is slow, in ms: Claude Code's fullscreen
 * mode through herdr took 35-100 ms; pi, Claude Code on its own and vim, 10-25 ms.
 * (webtty, ADR 069)
 */
export const SLOW_ANSWER_MS = 40;

/**
 * The most ticks one go sends to a slow app. It shows a dozen updates a second, so a hard
 * TrackPoint push (300 lines a second and more) moved 24 lines an update, up to 190, as
 * uneven jumps; capped, the updates are even and the push scrolls less far. Ticks past one
 * more go are dropped, so the scroll stops when the push does. (webtty, ADR 069)
 */
export const SLOW_GO_TICKS = 12;

/**
 * Sends the scroll ticks of wheel events to an app spread over time instead of
 * in one burst: a TrackPoint sends a delta of up to 20 lines every 30-200 ms, and
 * a wheel notch several lines at once, which an app would otherwise scroll in
 * jumps. The queued ticks follow a `Glide` as each event's `Pace` says, but
 * evenly, a few per frame; a new event's ticks join the ones still queued. The count is rounded up,
 * so the first tick goes out on the next frame and a 1-tick notch is not held
 * back. A direction change drops the queued ticks, as `wheelTicks` drops its
 * remainder.
 *
 * Ticks that went out wait for the app to answer, with output that leaves no synchronized
 * update open (the terminal calls {@link TickPacer.answered}), before the next go:
 * the ticks due meanwhile are sent together. An app that redraws its whole screen per
 * tick (Claude Code's fullscreen mode, through herdr) took 100 ms or more a redraw on a
 * large screen, so ticks sent a frame apart queued up in it and it jumped when it caught
 * up; given together, it redraws once for them. An app that answers within a frame gets
 * them as before, and one that does not answer at all every {@link ANSWER_WAIT_MS}. A
 * slow app (answers over {@link SLOW_ANSWER_MS} on average) gets at most
 * {@link SLOW_GO_TICKS} ticks a go. (webtty, ADR 069)
 */
export class TickPacer {
  /** Progress through the queued ticks: `glide.value` ticks are due, `sent` went out. */
  private readonly glide = new Glide();
  private sent = 0;
  private seq = '';
  private dir = 0;
  private frame = 0;
  /** When ticks last went out, until the app answers; null once it has. */
  private awaitingSince: number | null = null;
  /** The app's answer time, a running average in ms. */
  private answerMs = 0;

  constructor(private readonly send: (data: string) => void) {}

  /** Queues `count` ticks of `seq` in direction `dir` (-1 or 1) to send as `pace` says. */
  push(seq: string, dir: number, count: number, pace: Pace): void {
    if (dir !== this.dir) this.cancel();
    this.dir = dir;
    // The latest event's sequence: its cell is where the pointer is now.
    this.seq = seq;
    const target = this.glide.target + count;
    if (pace.duration <= 0 && !pace.omega) {
      const now = performance.now();
      if (!this.waiting(now)) {
        this.go(target - this.sent, now);
        if (this.sent >= target) {
          this.reset();
          return;
        }
      }
      // Due at once, but the app has not answered the last ticks (they go together when it
      // does), or is slow and takes them a go at a time
      this.glide.jump(target);
      if (!this.frame) this.frame = requestAnimationFrame(this.step);
      return;
    }
    // Evenly, whatever the pace's easing: an app moves in whole lines, so easing
    // would only bunch the ticks.
    this.glide.retarget(target, { ...pace, ease: linear }, performance.now());
    if (!this.frame) this.frame = requestAnimationFrame(this.step);
  }

  /** The app answered the ticks that went out (its output arrived): the next ones may go. */
  answered(): void {
    if (this.awaitingSince === null) return;
    const took = Math.min(performance.now() - this.awaitingSince, ANSWER_WAIT_MS);
    this.answerMs = this.answerMs ? 0.7 * this.answerMs + 0.3 * took : took;
    this.awaitingSince = null;
  }

  /** Drops the queued ticks. */
  cancel(): void {
    this.reset();
    this.dir = 0;
  }

  private reset(): void {
    this.glide.jump(0);
    this.sent = 0;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private readonly step = (now: number): void => {
    this.frame = 0;
    this.glide.step(now, 1e-3);
    const target = this.glide.target;
    const due = Math.min(target, Math.ceil(this.glide.value - 1e-9)) - this.sent;
    if (due > 0 && !this.waiting(now)) this.go(due, now);
    if (this.sent < target) {
      this.frame = requestAnimationFrame(this.step);
    } else {
      this.reset();
    }
  };

  /** Sends the `due` ticks, at most {@link SLOW_GO_TICKS} of them to a slow app. */
  private go(due: number, now: number): void {
    if (this.answerMs <= SLOW_ANSWER_MS || due <= SLOW_GO_TICKS) {
      this.emit(due, now);
      return;
    }
    // Ticks past one more go are dropped: the app could not have shown them evenly
    this.sent += Math.max(0, due - 2 * SLOW_GO_TICKS);
    this.emit(SLOW_GO_TICKS, now);
  }

  /** Sends `count` ticks, which then wait for the app's answer. */
  private emit(count: number, now: number): void {
    this.send(this.seq.repeat(count));
    this.sent += count;
    this.awaitingSince = now;
  }

  /** Ticks went out under {@link ANSWER_WAIT_MS} ago and the app has not answered them. */
  private waiting(now: number): boolean {
    return this.awaitingSince !== null && now - this.awaitingSince < ANSWER_WAIT_MS;
  }
}
