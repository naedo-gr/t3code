import { describe, expect, it } from "vite-plus/test";

import {
  createProjectSwipeTracker,
  resolveSwipeRelease,
  type SwipeOutput,
} from "./projectSwipe.logic";

const WIDTH = 280;
const TILES = 5;

type Input =
  | { readonly t: number; readonly kind: "wheel"; readonly dx: number; readonly dy?: number }
  | { readonly t: number; readonly kind: "begin" | "end" };

interface Stroke {
  readonly events: Input[];
  /** When the last wheel event of the stroke and its momentum arrived. */
  readonly last: number;
}

/**
 * A macOS trackpad flick: fingers ramp up, lift, then momentum decays at the frame rate. With
 * `momentum` set, fingers land again after that many momentum events and cut it off.
 */
function flick(
  t0: number,
  direction: 1 | -1,
  options: {
    readonly ramp?: readonly number[];
    readonly fingerMs?: number;
    readonly frameMs?: number | ((index: number) => number);
    readonly momentum?: number;
    readonly merge?: boolean;
    /** The first momentum delta. macOS starts it from the fingers' recent speed, which can be
     * well above their last event when they ease off before lifting. */
    readonly launch?: number;
  } = {},
): Stroke {
  const ramp = options.ramp ?? [2, 6, 14, 26, 36];
  const fingerMs = options.fingerMs ?? 8;
  const frame = options.frameMs ?? 16;
  const events: Input[] = [];
  let t = t0;
  for (const delta of ramp) {
    events.push({ t, kind: "wheel", dx: direction * delta });
    t += fingerMs;
  }
  t -= fingerMs;
  let delta = options.launch ?? ramp.at(-1)! * 1.8;
  for (let index = 0; delta >= 0.5 && index < (options.momentum ?? Infinity); index += 1) {
    const step = typeof frame === "number" ? frame : frame(index);
    // A busy frame hands over two momentum events as one.
    const merged = options.merge === true && index % 3 === 2;
    t += merged ? step * 2 : step;
    const dx = merged ? delta + delta * 0.92 : delta;
    events.push({ t, kind: "wheel", dx: direction * Math.round(dx) });
    delta *= merged ? 0.92 * 0.92 : 0.92;
  }
  return { events, last: t };
}

/** Fast flicks, each landing `gap` ms after the last event of the one before. */
function flicks(
  count: number,
  direction: 1 | -1,
  options: Parameters<typeof flick>[2] & { readonly gap?: number; readonly ipcLag?: number },
) {
  const events: Input[] = [];
  let t = 0;
  for (let index = 0; index < count; index += 1) {
    const last = index === count - 1;
    const stroke = flick(t, direction, last ? { ...options, momentum: Infinity } : options);
    events.push({ t: t + (options.ipcLag ?? 0), kind: "begin" });
    events.push(...stroke.events);
    t = stroke.last + (options.gap ?? 30);
    // The desktop app ends a scroll when fingers cut its momentum, or when the momentum runs out.
    events.push({
      t: (index < count - 1 ? t : stroke.last + 16) + (options.ipcLag ?? 0),
      kind: "end",
    });
  }
  return events;
}

function play(
  inputs: readonly Input[],
  options: { readonly desktop: boolean; readonly from?: number },
) {
  const tracker = createProjectSwipeTracker({ hasScrollEnd: options.desktop });
  let tile = options.from ?? 1;
  const switches: number[] = [];
  let stays = 0;
  const apply = (outputs: SwipeOutput[]) => {
    for (const output of outputs) {
      if (output.type !== "release") continue;
      const direction = resolveSwipeRelease(output, WIDTH);
      const next = direction === null ? tile : tile + direction;
      if (next === tile || next < 0 || next >= TILES) stays += 1;
      else switches.push((tile = next));
    }
  };
  const runTimers = (until: number) => {
    for (
      let due = tracker.nextDeadline();
      due !== null && due <= until;
      due = tracker.nextDeadline()
    ) {
      apply(tracker.tick(due));
    }
  };
  const sorted = inputs
    .filter((input) => options.desktop || input.kind === "wheel")
    .toSorted((a, b) => a.t - b.t);
  for (const input of sorted) {
    runTimers(input.t);
    if (input.kind === "wheel") {
      apply(tracker.wheel({ deltaX: input.dx, deltaY: input.dy ?? 0, timeStamp: input.t }));
    } else if (input.kind === "begin") {
      apply(tracker.scrollBegin());
    } else {
      apply(tracker.scrollEnd(input.t));
    }
  }
  runTimers(Number.POSITIVE_INFINITY);
  return { tile, switches, stays };
}

describe.each([
  ["web", false],
  ["desktop", true],
] as const)("project swipe on %s", (_surface, desktop) => {
  it(`fast flicks step one tile each, however early they cut the momentum `, () => {
    for (const ramp of [
      [2, 6, 14, 26, 36],
      [1, 4, 9, 15, 18],
      [5, 20, 40],
    ]) {
      for (const momentum of [0, 1, 2, 3, 5, 8, 14]) {
        for (const gap of [12, 30, 60]) {
          for (const ipcLag of desktop ? [0, 15, 45] : [0]) {
            const result = play(flicks(3, 1, { ramp, momentum, gap, ipcLag }), { desktop });
            expect({ ramp, momentum, gap, ipcLag, ...result }).toEqual({
              ramp,
              momentum,
              gap,
              ipcLag,
              tile: 4,
              switches: [2, 3, 4],
              stays: 0,
            });
          }
        }
      }
    }
  });

  it(`flicks back the other way just as fast `, () => {
    const result = play(flicks(3, -1, { momentum: 3, gap: 25, ipcLag: 20 }), {
      desktop,
      from: 4,
    });
    expect(result).toEqual({ tile: 1, switches: [3, 2, 1], stays: 0 });
  });

  it(`one flick's long momentum switches once, even with jittery or merged frames `, () => {
    const jitter = (index: number) => (index % 2 === 0 ? 9 : 24);
    for (const frameMs of [8, 16, jitter]) {
      for (const merge of [false, true]) {
        const stroke = flick(0, 1, { frameMs, merge });
        const inputs: Input[] = [
          { t: 0, kind: "begin" },
          ...stroke.events,
          { t: stroke.last + 20, kind: "end" },
        ];
        expect(play(inputs, { desktop })).toEqual({ tile: 2, switches: [2], stays: 0 });
      }
    }
  });

  it(`a flick that eases off before lifting switches once `, () => {
    for (const [ramp, launch] of [
      [[4, 14, 30, 36, 20, 10], 36],
      [[3, 10, 24, 30, 18], 30],
      [[6, 20, 34, 26, 14, 6], 28],
    ] as const) {
      for (const frameMs of [8, 16]) {
        for (const merge of [false, true]) {
          const stroke = flick(0, 1, { ramp, launch, frameMs, merge });
          const inputs: Input[] = [
            { t: 0, kind: "begin" },
            ...stroke.events,
            { t: stroke.last + 20, kind: "end" },
          ];
          expect({ ramp, frameMs, merge, ...play(inputs, { desktop }) }).toEqual({
            ramp,
            frameMs,
            merge,
            tile: 2,
            switches: [2],
            stays: 0,
          });
        }
      }
    }
  });

  it(`a slow drag past the threshold switches on release, and a short one stays `, () => {
    const drag = (distance: number): Input[] => {
      const events: Input[] = [{ t: 0, kind: "begin" }];
      let t = 0;
      for (let moved = 0; moved < distance; moved += 4) {
        events.push({ t: (t += 16), kind: "wheel", dx: moved < 8 ? 2 : 4 });
      }
      events.push({ t: t + 30, kind: "end" });
      return events;
    };
    expect(play(drag(WIDTH * 0.5), { desktop })).toEqual({ tile: 2, switches: [2], stays: 0 });
    expect(play(drag(WIDTH * 0.2), { desktop })).toEqual({ tile: 1, switches: [], stays: 1 });
  });

  it(`a slow drag that pauses and carries on is still one swipe `, () => {
    const events: Input[] = [{ t: 0, kind: "begin" }];
    let t = 0;
    for (let index = 0; index < 15; index += 1) events.push({ t: (t += 16), kind: "wheel", dx: 4 });
    t += 120;
    for (let index = 0; index < 4; index += 1) events.push({ t: (t += 16), kind: "wheel", dx: 1 });
    for (let index = 0; index < 20; index += 1) events.push({ t: (t += 16), kind: "wheel", dx: 6 });
    events.push({ t: t + 30, kind: "end" });
    expect(play(events, { desktop })).toEqual({ tile: 2, switches: [2], stays: 0 });
  });

  it(`a vertical scroll never switches `, () => {
    const events: Input[] = [{ t: 0, kind: "begin" }];
    for (let index = 0; index < 30; index += 1) {
      events.push({ t: index * 16, kind: "wheel", dx: index % 3 === 0 ? 2 : 0, dy: 12 });
    }
    events.push({ t: 30 * 16 + 20, kind: "end" });
    expect(play(events, { desktop })).toEqual({ tile: 1, switches: [], stays: 0 });
  });
});

describe("project swipe", () => {
  it("random fast flick runs with jittery frames land where they aim", () => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const between = (low: number, high: number) => low + random() * (high - low);
    for (let trial = 0; trial < 400; trial += 1) {
      const desktop = trial % 2 === 0;
      const peak = between(16, 45);
      // Half the flicks ease off before lifting, and their momentum relaunches near the peak.
      const easeOff = random() < 0.5;
      const ramp = [
        peak * 0.08,
        peak * 0.3,
        peak * 0.65,
        peak,
        ...(easeOff ? [peak * 0.55, peak * 0.25] : []),
      ].map(Math.round);
      const count = 1 + Math.floor(random() * 4);
      const frame = random() < 0.5 ? 8.3 : 16.7;
      const inputs = flicks(count, 1, {
        ramp,
        fingerMs: between(7, 12),
        // Wheel events carry the trackpad's own timestamps, steady at the display rate even when
        // the page is busy; a busy page merges events instead.
        frameMs: () => frame + between(-1.5, 1.5),
        momentum: Math.floor(between(0, 12)),
        gap: between(10, 70),
        ipcLag: between(0, 50),
        merge: random() < 0.3,
        ...(easeOff ? { launch: peak * between(0.7, 1.1) } : {}),
      });
      const result = play(inputs, { desktop, from: 0 });
      expect({ trial, ...result }).toEqual({
        trial,
        tile: count,
        switches: Array.from({ length: count }, (_, index) => index + 1),
        stays: 0,
      });
    }
  });

  it("held fingers keep a desktop swipe open until they lift", () => {
    const events: Input[] = [{ t: 0, kind: "begin" }];
    let t = 0;
    for (let moved = 0; moved < WIDTH * 0.5; moved += 5) {
      events.push({ t: (t += 16), kind: "wheel", dx: 5 });
    }
    // A second of stillness sends no wheel events, and no release.
    const held = play(events, { desktop: true });
    expect(held).toEqual({ tile: 1, switches: [], stays: 0 });
    events.push({ t: t + 1000, kind: "end" });
    expect(play(events, { desktop: true })).toEqual({ tile: 2, switches: [2], stays: 0 });
  });

  it("a scroll end that trails the next flick's start does not cut that flick short", () => {
    const first = flick(0, 1, { momentum: 4 });
    const secondAt = first.last + 30;
    const second = flick(secondAt, 1);
    const events: Input[] = [
      { t: 0, kind: "begin" },
      ...first.events,
      ...second.events,
      // Both IPC signals for the cut arrive after the second flick is underway.
      { t: secondAt + 20, kind: "end" },
      { t: secondAt + 22, kind: "begin" },
      { t: second.last + 20, kind: "end" },
    ];
    expect(play(events, { desktop: true })).toEqual({ tile: 3, switches: [2, 3], stays: 0 });
  });
});
