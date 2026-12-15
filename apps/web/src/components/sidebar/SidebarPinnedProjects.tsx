import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ThreadListRowStatusInput } from "@t3tools/client-runtime/state/thread-status";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import type { ContextMenuSource } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { FolderIcon } from "lucide-react";
import {
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { contextMenuSourceOf } from "~/contextMenuSource";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn, isMacPlatform } from "~/lib/utils";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useDelegatedUnderParent } from "~/state/entities";
import { useUiStateStore } from "~/uiStateStore";
import { hasHorizontalScroller } from "../HistorySwipeNavigation";
import { ProjectFavicon } from "../ProjectFavicon";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { FOLDER_DOT_LABEL } from "./SidebarProjectFolderHeader";
import {
  createProjectSwipeTracker,
  resolveSwipeRelease,
  type SwipeOutput,
} from "./projectSwipe.logic";
import { TopStatusIcon } from "./SidebarThreadRow";

const ALL_PROJECTS = "";
const NO_ORDER: readonly string[] = [];
const PinnedOrder = Schema.Array(Schema.String);
const SETTLE_MS = 240;
const FLICK_SETTLE_MS = 150;
const EDGE_RESISTANCE = 0.2;
const FADE = 0.5;
const MAX_TILES_PER_ROW = 5;
const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";

// The thread rows' status icons, one per project folder dot.
const TILE_STATUS = {
  attention: { icon: "approval", className: "text-warning-foreground" },
  failed: { icon: "failed", className: "text-error-foreground" },
  working: { icon: "working", className: "text-info-foreground" },
  unread: { icon: "done", className: "text-success-foreground" },
} as const;

// Full strength on the padding ring, a faint tint inside. One shorthand: a later `mask` would reset
// a separately set composite and light the whole tile.
const GLOW_RING_MASK = {
  mask: "linear-gradient(#000 0 0) subtract, linear-gradient(rgb(0 0 0 / 0.88) 0 0) content-box",
};

interface Swipe {
  /** The tile the swipe started on. */
  readonly origin: string | null;
  /** The tile whose list shows beside the origin's, if any. */
  previewing: string | null;
  /** Finger travel, negative toward the next tile. */
  travel: number;
  /** Where the list stood when the swipe began, mid-slide from the last switch. */
  readonly carry: number;
  readonly width: number;
}

function scopeKeysFor(key: string): readonly string[] {
  return key === ALL_PROJECTS ? [] : [key];
}

function currentX(element: HTMLElement) {
  const { transform } = getComputedStyle(element);
  return transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m41;
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Slides the new list in from the side the swipe or click points at. */
function slideIn(viewport: HTMLElement, direction: 1 | -1, width: number) {
  viewport.style.transform = "";
  viewport.style.opacity = "";
  if (prefersReducedMotion()) return null;
  return viewport.animate(
    [
      { transform: `translateX(${direction * width * 0.3}px)`, opacity: 0 },
      { transform: "none", opacity: 1 },
    ],
    { duration: 220, easing: EASE_OUT },
  );
}

/**
 * Pinned projects as tiles under the sidebar search. Two-finger trackpad swipes over the sidebar
 * move the project scope through All projects and the pinned projects, like browser spaces.
 */
export function SidebarPinnedProjects({
  scopeGroups,
  threads,
  projectScopeKeys,
  contentRef,
  onSetProjectScopeKeys,
  onPreviewProjectScopeKeys,
  onProjectContextMenu,
}: {
  readonly scopeGroups: readonly SidebarProjectSnapshot[];
  readonly threads: readonly EnvironmentThreadShell[];
  readonly projectScopeKeys: readonly string[];
  readonly contentRef: RefObject<HTMLElement | null>;
  readonly onSetProjectScopeKeys: (keys: readonly string[]) => void;
  /** Shows a scope without storing it; null returns to the stored one. */
  readonly onPreviewProjectScopeKeys: (keys: readonly string[] | null) => void;
  readonly onProjectContextMenu: (
    project: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const delegatedUnderParent = useDelegatedUnderParent();
  const now = useNowMinute();
  // Pins missing here follow in project order; keys of unpinned projects keep their place.
  const [pinnedOrder, setPinnedOrder] = useLocalStorage(
    "t3code:pinned-project-order",
    NO_ORDER,
    PinnedOrder,
  );
  const pinned = orderPinnedProjects(
    scopeGroups.filter((project) => project.pinned),
    pinnedOrder,
  );
  const ring = [ALL_PROJECTS, ...pinned.map((project) => project.projectKey)];
  const currentKey =
    projectScopeKeys.length === 0
      ? ALL_PROJECTS
      : projectScopeKeys.length === 1
        ? projectScopeKeys[0]!
        : null;
  const enabled = pinned.length > 0;
  const swipeEnabled = useClientSettings((settings) => settings.sidebarProjectSwipeEnabled);
  // During a swipe the tiles mark where letting go would land, not the list being previewed.
  const [swipeLanding, setSwipeLanding] = useState<{ readonly key: string | null } | null>(null);
  const shownKey = swipeLanding ? swipeLanding.key : currentKey;
  const showLanding = useStableCallback((key: string | null | undefined) =>
    setSwipeLanding(key === undefined ? null : { key }),
  );
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  // A drag ends with a click on the tile it moved; that click must not switch projects.
  const dragging = useRef(false);

  // Each tile wears the status dot its project's folder header would show; All covers every thread.
  // Settled and snoozed threads ask for nothing, so they never light a tile.
  const tileKeyByProject = new Map<string, string>();
  for (const project of pinned) {
    for (const ref of project.memberProjectRefs) {
      tileKeyByProject.set(`${ref.environmentId}:${ref.projectId}`, project.projectKey);
    }
  }
  const threadsByTile = new Map<string, ThreadListRowStatusInput[]>([[ALL_PROJECTS, []]]);
  if (enabled) {
    for (const thread of filterVisibleThreadListThreads(threads, { delegatedUnderParent })) {
      if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now })) continue;
      const visited: ThreadListRowStatusInput = {
        ...thread,
        lastVisitedAt: resolveThreadLastVisitedAt(
          thread.lastVisitedAt,
          localLastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
        ),
      };
      threadsByTile.get(ALL_PROJECTS)!.push(visited);
      const tileKey = tileKeyByProject.get(`${thread.environmentId}:${thread.projectId}`);
      if (tileKey === undefined) continue;
      const bucket = threadsByTile.get(tileKey);
      if (bucket) bucket.push(visited);
      else threadsByTile.set(tileKey, [visited]);
    }
  }

  // An unpinned or multi-project scope sits between All projects and the first pin.
  const targetFrom = useStableCallback((origin: string | null, direction: 1 | -1) => {
    const index = origin === null ? -1 : ring.indexOf(origin);
    if (index === -1) return ring[direction === 1 ? 1 : 0] ?? null;
    return ring[index + direction] ?? null;
  });
  const readCurrentKey = useStableCallback(() => currentKey);
  const commit = useStableCallback((key: string) => onSetProjectScopeKeys(scopeKeysFor(key)));
  const preview = useStableCallback((key: string | null) =>
    onPreviewProjectScopeKeys(key === null ? null : scopeKeysFor(key)),
  );
  const onRenderedRef = useRef<((key: string | null) => void) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the swipe which list the sidebar just rendered, before paint, so it can place that list without a flash
  useLayoutEffect(() => {
    onRenderedRef.current?.(currentKey);
  }, [currentKey]);

  const select = (key: string) => {
    if (key === currentKey || dragging.current) return;
    const index = currentKey === null ? -1 : ring.indexOf(currentKey);
    const from = index === -1 ? 0.5 : index;
    commit(key);
    const viewport = contentRef.current?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (viewport) slideIn(viewport, ring.indexOf(key) > from ? 1 : -1, viewport.clientWidth);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for trackpad wheel gestures on the sidebar DOM and drives its slide animation directly
  useEffect(() => {
    if (!enabled || !swipeEnabled || !isMacPlatform(navigator.platform)) return;
    const viewport = contentRef.current?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    const root = contentRef.current?.closest<HTMLElement>('[data-sidebar="sidebar"]');
    // The scroll area clips both lists while they slide.
    const frame = viewport?.parentElement;
    if (!viewport || !root || !frame) return;
    // Tells the history swipe to leave the sidebar to this gesture.
    root.dataset.projectSwipe = "";
    const tracker = createProjectSwipeTracker({ hasScrollEnd: window.desktopBridge !== undefined });
    let timer: number | undefined;
    let swipe: Swipe | null = null;
    let settling: Animation[] = [];
    let settled: (() => void) | null = null;
    // Where a new touch caught the list mid-slide, until its swipe starts or lets go.
    let carry = 0;
    // The commit whose list has not rendered yet; the live list stays hidden until it does.
    let awaiting: string | null = null;
    let rendered = readCurrentKey();
    // The tile a release just switched to, until the sidebar renders it.
    let committed: { key: string } | null = null;
    // A frozen copy of the list the swipe started on, so it slides out beside the next one.
    let snapshot: HTMLElement | null = null;
    // The scope a cancelled swipe returns to; the snapshot covers until its list renders.
    let returning: { key: string | null } | null = null;
    // The list's scroll when the swipe began, put back if it lets go without switching.
    let restore: { key: string | null; scrollTop: number } | null = null;
    let landing: string | null | undefined;
    const markLanding = (key: string | null | undefined) => {
      if (key === landing) return;
      landing = key;
      showLanding(key);
    };

    const opacityAt = (x: number, width: number) => Math.max(0, 1 - (Math.abs(x) / width) * FADE);
    const place = (element: HTMLElement, x: number, width: number) => {
      element.style.transform = x === 0 ? "" : `translateX(${x}px)`;
      element.style.opacity = x === 0 ? "" : String(opacityAt(x, width));
    };
    const slide = (
      element: HTMLElement,
      from: number,
      to: number,
      width: number,
      duration = SETTLE_MS,
    ) =>
      element.animate(
        [
          { transform: `translateX(${from}px)`, opacity: opacityAt(from, width) },
          { transform: `translateX(${to}px)`, opacity: opacityAt(to, width) },
        ],
        { duration, easing: EASE_OUT, fill: "forwards" },
      );
    // Lands a running switch at once, so the next flick starts from the settled list.
    const finishSettling = () => {
      const done = settled;
      settled = null;
      done?.();
      for (const animation of settling) animation.cancel();
      settling = [];
    };
    const settle = (animations: Animation[], done: () => void) => {
      if (prefersReducedMotion() || animations.length === 0) {
        for (const animation of animations) animation.cancel();
        return done();
      }
      settling = animations;
      settled = done;
      animations[0]!.onfinish = finishSettling;
    };
    const dropSnapshot = () => {
      snapshot?.remove();
      snapshot = null;
    };
    const takeSnapshot = () => {
      dropSnapshot();
      const copy = viewport.cloneNode(true) as HTMLElement;
      for (const element of copy.querySelectorAll("[id]")) element.removeAttribute("id");
      copy.inert = true;
      copy.setAttribute("aria-hidden", "true");
      Object.assign(copy.style, {
        position: "absolute",
        inset: "0",
        pointerEvents: "none",
        visibility: "hidden",
      });
      frame.append(copy);
      copy.scrollTop = viewport.scrollTop;
      snapshot = copy;
    };
    const rest = () => {
      awaiting = null;
      viewport.style.visibility = "";
      place(viewport, 0, 1);
      viewport.style.pointerEvents = "";
      dropSnapshot();
    };

    // Where the origin list sits; the target's list follows one sidebar width further along.
    const measure = (g: Swipe) => {
      // The fingers pick the way; a list still sliding in from the last switch does not.
      const direction: 1 | -1 = g.travel < 0 || (g.travel === 0 && g.carry < 0) ? 1 : -1;
      const target = targetFrom(g.origin, direction);
      const travel = target === null ? g.travel * EDGE_RESISTANCE : g.travel;
      const x = Math.max(-g.width, Math.min(g.width, g.carry + travel));
      return { direction, target, x, targetX: x + direction * g.width };
    };
    const showsTarget = (g: Swipe) =>
      snapshot !== null && g.previewing !== null && rendered === g.previewing;
    const paintSwipe = (g: Swipe) => {
      const { x, targetX } = measure(g);
      if (showsTarget(g)) {
        place(viewport, targetX, g.width);
        place(snapshot!, x, g.width);
        snapshot!.style.visibility = "";
      } else {
        place(viewport, x, g.width);
        if (snapshot) snapshot.style.visibility = "hidden";
      }
    };
    const update = (g: Swipe) => {
      const { target } = measure(g);
      if (target !== g.previewing) {
        g.previewing = target;
        preview(target);
      }
      const lands =
        target !== null &&
        resolveSwipeRelease({ travel: g.travel, flick: false }, g.width) !== null;
      markLanding(lands ? target : g.origin);
      paintSwipe(g);
    };
    onRenderedRef.current = (key) => {
      rendered = key;
      if (committed && (committed.key === key || !swipe)) committed = null;
      if (awaiting === key) {
        awaiting = null;
        viewport.style.visibility = "";
      }
      if (restore) viewport.scrollTop = key === restore.key ? restore.scrollTop : 0;
      if (returning && key === returning.key) {
        returning = null;
        restore = null;
        rest();
      }
      if (swipe) paintSwipe(swipe);
    };
    const settleCarry = () => {
      if (carry !== 0) settle([slide(viewport, carry, 0, root.clientWidth)], rest);
      carry = 0;
    };
    const cancel = (g: Swipe) => {
      const { direction, x, targetX } = measure(g);
      if (!showsTarget(g)) {
        if (g.previewing !== null) preview(null);
        markLanding(undefined);
        restore = null;
        dropSnapshot();
        return settle([slide(viewport, x, 0, g.width)], rest);
      }
      // The snapshot slides home; the real list follows once the origin renders under it.
      returning = { key: g.origin };
      const back = snapshot!;
      settle(
        [slide(back, x, 0, g.width), slide(viewport, targetX, direction * g.width, g.width)],
        () => {
          place(back, 0, 1);
          viewport.style.opacity = "0";
          preview(null);
          markLanding(undefined);
          // Never leave the list hidden if the origin's render does not arrive.
          window.setTimeout(() => {
            if (returning === null) return;
            returning = null;
            restore = null;
            rest();
          }, 500);
        },
      );
    };
    const release = (g: Swipe, flick: boolean) => {
      const direction = resolveSwipeRelease({ travel: g.travel, flick }, g.width);
      const target = direction === null ? null : targetFrom(g.origin, direction);
      if (direction === null || target === null) return cancel(g);
      const { x, targetX } = measure(g);
      restore = null;
      commit(target);
      markLanding(undefined);
      if (rendered !== target) {
        committed = { key: target };
        awaiting = target;
        viewport.style.visibility = "hidden";
        if (snapshot) snapshot.style.visibility = "";
      }
      const duration = flick ? FLICK_SETTLE_MS : SETTLE_MS;
      settle(
        [
          slide(viewport, targetX, 0, g.width, duration),
          ...(snapshot ? [slide(snapshot, x, -direction * g.width, g.width, duration)] : []),
        ],
        rest,
      );
    };

    const apply = (outputs: readonly SwipeOutput[]) => {
      for (const output of outputs) {
        if (output.type === "touch") {
          if (returning !== null || settled === null) continue;
          // The next swipe picks the list up where the last switch's slide has it.
          const caught = currentX(viewport);
          finishSettling();
          carry = caught;
          place(viewport, carry, root.clientWidth);
        } else if (output.type === "start") {
          // A flick right after a switch starts from it, even before the sidebar renders it.
          const origin = committed?.key ?? readCurrentKey();
          restore = { key: origin, scrollTop: viewport.scrollTop };
          takeSnapshot();
          // Rows sliding under a still pointer would open their hover cards.
          viewport.style.pointerEvents = "none";
          swipe = {
            origin,
            previewing: null,
            travel: output.travel,
            carry,
            width: root.clientWidth,
          };
          carry = 0;
          update(swipe);
        } else if (output.type === "move") {
          if (!swipe) continue;
          swipe.travel = output.travel;
          update(swipe);
        } else if (output.type === "release") {
          if (!swipe) continue;
          const g = swipe;
          swipe = null;
          g.travel = output.travel;
          release(g, output.flick);
        } else if (swipe) {
          const g = swipe;
          swipe = null;
          cancel(g);
        } else {
          settleCarry();
        }
      }
    };
    const schedule = () => {
      window.clearTimeout(timer);
      const due = tracker.nextDeadline();
      if (due === null) return;
      timer = window.setTimeout(
        () => {
          apply(tracker.tick(performance.now()));
          // A touch that never became a swipe leaves the list where it caught it.
          if (!swipe) settleCarry();
          schedule();
        },
        Math.max(0, due - performance.now()),
      );
    };

    const unsubscribeScrollBegin = window.desktopBridge?.onTrackpadScrollBegin(() => {
      apply(tracker.scrollBegin());
      schedule();
    });
    const unsubscribeScrollEnd = window.desktopBridge?.onTrackpadScrollEnd(() => {
      apply(tracker.scrollEnd(performance.now()));
      schedule();
    });
    const onWheel = (event: WheelEvent) => {
      apply(
        tracker.wheel({
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          timeStamp: event.timeStamp,
          ignore:
            event.ctrlKey ||
            event.shiftKey ||
            event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
            returning !== null,
          blocked: () => hasHorizontalScroller(event.composedPath()),
        }),
      );
      schedule();
    };
    root.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      window.clearTimeout(timer);
      tracker.reset();
      unsubscribeScrollBegin?.();
      unsubscribeScrollEnd?.();
      root.removeEventListener("wheel", onWheel);
      delete root.dataset.projectSwipe;
      onRenderedRef.current = null;
      if (swipe?.previewing != null) preview(null);
      markLanding(undefined);
      for (const animation of settling) animation.cancel();
      rest();
    };
  }, [commit, contentRef, enabled, preview, readCurrentKey, showLanding, swipeEnabled, targetFrom]);

  if (!enabled) return null;
  // Like Dia: up to five tiles share a row; more wrap into even rows, a short last row centered.
  const columns = Math.ceil(ring.length / Math.ceil(ring.length / MAX_TILES_PER_ROW));
  const tileWidth = `calc((100% - ${columns - 1} * 0.375rem) / ${columns})`;
  const pinnedKeys = pinned.map((project) => project.projectKey);
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    window.setTimeout(() => {
      dragging.current = false;
    });
    if (!over || active.id === over.id) return;
    const moved = arrayMove(
      pinnedKeys,
      pinnedKeys.indexOf(String(active.id)),
      pinnedKeys.indexOf(String(over.id)),
    );
    setPinnedOrder([...moved, ...pinnedOrder.filter((key) => !pinnedKeys.includes(key))]);
  };

  const renderTile = (key: string, tileProps: ComponentProps<"button">) => {
    const project = pinned.find((candidate) => candidate.projectKey === key);
    const label = project?.displayName ?? gt`All projects`;
    const isCurrent = key === shownKey;
    const dot = resolveSidebarFolderDot(threadsByTile.get(key) ?? []);
    return (
      <SharedTooltipTrigger
        key={key || "all"}
        label={label}
        side="bottom"
        render={
          <button
            type="button"
            role="radio"
            aria-checked={isCurrent}
            aria-label={dot ? `${label}${m(FOLDER_DOT_LABEL[dot])}` : label}
            onClick={() => select(key)}
            onContextMenu={(event) => {
              if (!project) return;
              event.preventDefault();
              onProjectContextMenu(
                project,
                { x: event.clientX, y: event.clientY },
                contextMenuSourceOf(event),
              );
            }}
            {...tileProps}
            style={{ width: tileWidth, ...tileProps.style }}
            className={cn(
              "relative flex h-10 cursor-pointer items-center justify-center rounded-xl text-sidebar-muted-foreground outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/70",
              isCurrent
                ? "bg-sidebar-row-active text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70"
                : "bg-sidebar-row-hover/50 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
              tileProps.className,
            )}
          />
        }
      >
        {isCurrent && project ? (
          // The icon, enlarged and blurred, lit through a ring and faintly through the tile.
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl p-0.5"
            style={GLOW_RING_MASK}
          >
            <span className="absolute top-1/2 left-0 flex aspect-square w-full -translate-y-1/2 blur-md saturate-200">
              <ProjectFavicon
                project={project}
                fallbackProjects={groupIconFallbacks(project.memberProjects, project)}
                className="size-full"
              />
            </span>
          </span>
        ) : null}
        {project ? (
          <ProjectFavicon
            project={project}
            fallbackProjects={groupIconFallbacks(project.memberProjects, project)}
            className="relative size-4"
          />
        ) : (
          <FolderIcon className="size-4" />
        )}
        {dot ? (
          <TopStatusIcon
            icon={TILE_STATUS[dot].icon}
            className={cn("absolute top-1 right-1 size-3", TILE_STATUS[dot].className)}
          />
        ) : null}
      </SharedTooltipTrigger>
    );
  };

  return (
    <div
      role="radiogroup"
      aria-label={gt`Pinned projects`}
      className="mt-1.5 flex flex-wrap justify-center gap-1.5"
    >
      {renderTile(ALL_PROJECTS, {})}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={() => {
          dragging.current = true;
        }}
        onDragEnd={handleDragEnd}
        onDragCancel={() => {
          dragging.current = false;
        }}
      >
        <SortableContext items={pinnedKeys} strategy={rectSortingStrategy}>
          {pinnedKeys.map((key) => (
            <SortableTile key={key} id={key} render={renderTile} />
          ))}
        </SortableContext>
      </DndContext>
    </div>
  );
}

/** Pinned projects in the order the user dragged them into; the rest keep their project order. */
function orderPinnedProjects(
  projects: readonly SidebarProjectSnapshot[],
  order: readonly string[],
) {
  const rank = new Map(order.map((key, index) => [key, index]));
  return projects.toSorted(
    (a, b) => (rank.get(a.projectKey) ?? order.length) - (rank.get(b.projectKey) ?? order.length),
  );
}

function SortableTile({
  id,
  render,
}: {
  readonly id: string;
  readonly render: (key: string, tileProps: ComponentProps<"button">) => ReactNode;
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    ...(transition ? { transition } : {}),
  };
  return render(id, {
    ...listeners,
    ref: setNodeRef,
    style,
    className: isDragging ? "z-10 cursor-grabbing" : undefined,
  });
}
