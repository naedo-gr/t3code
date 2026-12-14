import { isMomentumTail, isVerticalScroll } from "../HistorySwipeNavigation";

const AXIS_LOCK_DISTANCE = 8;
// Letting go past this share of the sidebar width keeps the next project.
const COMMIT_FRACTION = 0.35;
// A quick flick switches from a short swipe: this many pixels in one wheel event, along the swipe.
const FLICK_DELTA = 14;
const FLICK_MIN_DISTANCE = 20;
// A flick's momentum is clear after a few slowing events; a slow drag waits for the full tail.
const FLICK_DECAY_EVENTS = 3;
// Browsers send no trackpad scroll-end, so a pause in wheel events stands in for lifted fingers.
const IDLE_RELEASE_MS = 180;
// The desktop app's scroll-end arrives over IPC and can trail the next swipe's first wheel events.
const SCROLL_END_GRACE_MS = 60;
// Momentum only slows. Fingers landing on it stop it, then speed up: two events in a row well
// faster than the slowest momentum, each faster than the last, are a new stroke. Speeds, not deltas: a busy frame merges
// wheel events into one larger one.
const SLOWING_TOLERANCE = 1.1;
// Fingers lifting and landing again with no momentum between: the speed all but stops.
const SUDDEN_STOP = 0.3;
const RESTART_RATIO = 1.5;
const RESTART_SPEED = 0.2;
const RESTART_EVENTS = 2;
const MOMENTUM_EVENTS = 2;

export interface SwipeWheel {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly timeStamp: number;
  /** Ctrl (pinch zoom), Shift (sideways scroll) or line/page wheel units: never a swipe. */
  readonly ignore?: boolean;
  /** Read once the gesture picks the horizontal axis: a sideways scroller or dialog owns it. */
  readonly blocked?: () => boolean;
}

/** What the sidebar should do; `travel` is finger travel this gesture, negative toward next. */
export type SwipeOutput =
  | { readonly type: "touch" }
  | { readonly type: "start"; readonly travel: number }
  | { readonly type: "move"; readonly travel: number }
  | { readonly type: "release"; readonly travel: number; readonly flick: boolean }
  | { readonly type: "abort" };

/** Which way a release switches: 1 toward the next tile, -1 back, null to stay. */
export function resolveSwipeRelease(
  release: { readonly travel: number; readonly flick: boolean },
  width: number,
): 1 | -1 | null {
  if (Math.abs(release.travel) < width * COMMIT_FRACTION && !release.flick) return null;
  return release.travel < 0 ? 1 : -1;
}

interface Momentum {
  /** Consecutive events no faster than the one before. */
  slowing: number;
  /** Slowest speed in that run. */
  floor: number;
  /** Consecutive events well above the floor. */
  fast: number;
}

function noMomentum(slowing = 0, floor = Number.POSITIVE_INFINITY): Momentum {
  return { slowing, floor, fast: 0 };
}

/** Feeds one event's speed; true when it is fingers starting a new stroke over momentum. */
function newStroke(
  momentum: Momentum,
  speed: number,
  previousSpeed: number,
  delta: number,
  previousDelta: number,
) {
  if (
    momentum.slowing >= MOMENTUM_EVENTS &&
    speed > momentum.floor * RESTART_RATIO + RESTART_SPEED
  ) {
    // Momentum can launch above the fingers' last speed when they ease off before lifting, but
    // from there it only slows. Fingers speed up, in both delta and speed: timestamp jitter
    // fakes a faster speed, and a merged event a larger delta.
    const faster = speed > previousSpeed && delta > previousDelta;
    momentum.fast = faster ? momentum.fast + 1 : 0;
    return momentum.fast >= RESTART_EVENTS;
  }
  momentum.fast = 0;
  if (speed <= previousSpeed * SUDDEN_STOP) {
    momentum.slowing = Math.max(momentum.slowing + 1, MOMENTUM_EVENTS);
    momentum.floor = Math.min(momentum.floor, speed);
  } else if (speed <= previousSpeed * SLOWING_TOLERANCE) {
    momentum.slowing += 1;
    momentum.floor = Math.min(momentum.floor, speed);
  } else {
    Object.assign(momentum, noMomentum());
  }
  return false;
}

type State =
  | { kind: "idle" }
  | { kind: "pending"; sumX: number; sumY: number }
  | {
      kind: "tracking";
      travel: number;
      deltas: number[];
      /** Largest delta along the swipe. */
      peak: number;
      /** A delta grew: fingers moved. Momentum alone never speeds up, so it is never a flick. */
      rose: boolean;
      travelX: number;
      travelY: number;
      momentum: Momentum;
    }
  // Momentum still arriving after a release.
  | { kind: "coasting"; momentum: Momentum }
  | { kind: "ignored" };

/**
 * The trackpad swipe as a state machine over wheel events and the desktop app's scroll
 * begin/end signals, with no DOM, so tests can replay real flick timings.
 */
export function createProjectSwipeTracker(options: { readonly hasScrollEnd: boolean }) {
  let state: State = { kind: "idle" };
  let lastAt = Number.NEGATIVE_INFINITY;
  let lastDeltaX = 0;
  let lastSpeed = 0;
  let idleAt: number | null = null;
  let endAt: number | null = null;

  const release = (out: SwipeOutput[]) => {
    if (state.kind !== "tracking") return;
    const { travel, peak, rose } = state;
    out.push({
      type: "release",
      travel,
      flick: rose && Math.abs(travel) >= FLICK_MIN_DISTANCE && peak >= FLICK_DELTA,
    });
    state = { kind: "coasting", momentum: noMomentum(MOMENTUM_EVENTS, lastSpeed) };
  };

  return {
    wheel(event: SwipeWheel): SwipeOutput[] {
      const out: SwipeOutput[] = [];
      endAt = null;
      idleAt = event.timeStamp + IDLE_RELEASE_MS;
      const elapsed = Math.min(100, Math.max(4, event.timeStamp - lastAt));
      lastAt = event.timeStamp;
      const previousDeltaX = lastDeltaX;
      lastDeltaX = event.deltaX;
      const previousSpeed = lastSpeed;
      const speed = Math.abs(event.deltaX) / elapsed;
      lastSpeed = speed;
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      const turned =
        horizontal &&
        Math.sign(event.deltaX) * Math.sign(previousDeltaX) === -1 &&
        speed > RESTART_SPEED;
      const flicky = state.kind === "tracking" && state.rose && state.peak >= FLICK_DELTA;
      const stroke =
        (state.kind === "coasting" || state.kind === "tracking") &&
        newStroke(
          state.momentum,
          speed,
          previousSpeed,
          Math.abs(event.deltaX),
          Math.abs(previousDeltaX),
        );

      if (state.kind === "coasting") {
        if (!(horizontal && stroke) && !turned) return out;
        state = { kind: "idle" };
      }
      // Fingers landing on a flick's momentum start a new swipe: the last one lets go first.
      if (flicky && ((horizontal && stroke) || turned)) {
        release(out);
        state = { kind: "idle" };
      }
      if (state.kind === "idle") {
        out.push({ type: "touch" });
        state = event.ignore ? { kind: "ignored" } : { kind: "pending", sumX: 0, sumY: 0 };
      }
      if (state.kind === "ignored") return out;

      if (state.kind === "pending") {
        state.sumX += event.deltaX;
        state.sumY += event.deltaY;
        const travelX = Math.abs(state.sumX);
        const travelY = Math.abs(state.sumY);
        if (travelX + travelY < AXIS_LOCK_DISTANCE) return out;
        if (travelX <= travelY || isVerticalScroll(travelX, travelY) || event.blocked?.()) {
          state = { kind: "ignored" };
          out.push({ type: "abort" });
          return out;
        }
        state = {
          kind: "tracking",
          travel: -state.sumX,
          deltas: [Math.abs(event.deltaX)],
          peak: Math.abs(event.deltaX),
          rose: false,
          travelX,
          travelY,
          momentum: noMomentum(),
        };
        out.push({ type: "start", travel: state.travel });
        return out;
      }

      if (state.kind !== "tracking") return out;
      if (event.deltaX === 0 && event.deltaY === 0) {
        release(out);
        return out;
      }
      state.travelX += Math.abs(event.deltaX);
      state.travelY += Math.abs(event.deltaY);
      if (isVerticalScroll(state.travelX, state.travelY)) {
        state = { kind: "ignored" };
        out.push({ type: "abort" });
        return out;
      }
      const signed = state.travel < 0 ? event.deltaX : -event.deltaX;
      if (signed > (state.deltas.at(-1) ?? 0) + 1) state.rose = true;
      state.deltas = [...state.deltas.slice(-4), signed];
      state.travel -= event.deltaX;
      state.peak = Math.max(state.peak, signed);
      out.push({ type: "move", travel: state.travel });
      // Momentum after the fingers lift: they let go here.
      const flicked =
        state.rose && state.peak >= FLICK_DELTA && state.momentum.slowing >= FLICK_DECAY_EVENTS;
      if (flicked || isMomentumTail(state.deltas)) release(out);
      return out;
    },

    /** The desktop app saw fingers touch. It can trail the swipe it opens, so it only ends one
     * that is already coasting on momentum. */
    scrollBegin(): SwipeOutput[] {
      const out: SwipeOutput[] = [];
      if (state.kind === "tracking" && state.momentum.slowing >= FLICK_DECAY_EVENTS) release(out);
      if (state.kind !== "tracking" && state.kind !== "pending") state = { kind: "idle" };
      return out;
    },

    /** The desktop app saw the scroll end; wheel events within the grace keep the swipe going. */
    scrollEnd(now: number): SwipeOutput[] {
      endAt = now + SCROLL_END_GRACE_MS;
      return [];
    },

    /** Runs due timers; call at `nextDeadline()`. */
    tick(now: number): SwipeOutput[] {
      const out: SwipeOutput[] = [];
      if (endAt !== null && now >= endAt) {
        endAt = null;
        idleAt = null;
        release(out);
        state = { kind: "idle" };
      }
      if (idleAt !== null && now >= idleAt) {
        idleAt = null;
        // Held fingers send nothing; on desktop only the scroll end lets go.
        if (state.kind === "tracking" && options.hasScrollEnd) return out;
        release(out);
        state = { kind: "idle" };
      }
      return out;
    },

    nextDeadline(): number | null {
      if (endAt === null) return idleAt;
      if (idleAt === null) return endAt;
      return Math.min(endAt, idleAt);
    },

    reset() {
      state = { kind: "idle" };
      idleAt = null;
      endAt = null;
    },
  };
}

export type ProjectSwipeTracker = ReturnType<typeof createProjectSwipeTracker>;
