import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DropAnimation,
} from "@dnd-kit/core";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import { Button } from "../ui/button";
import type { LinearIssueUpdate, LinearTeam } from "./linearApi";
import { boardColumns, orderStates, type LinearIssue } from "./linearCycle.logic";
import { LinearIssueComposer } from "./LinearIssueComposer";
import {
  Avatar,
  Chip,
  IssueActions,
  PickMenu,
  PriorityIcon,
  ProgressRing,
  PullRequestChip,
  StatusIcon,
  Swap,
  shortDate,
  usePriorities,
} from "./linearUi";

type Change = (issue: LinearIssue, input: LinearIssueUpdate, patch: Partial<LinearIssue>) => void;

// The overlay settles into the card's new column, on the same curve as the app's panels.
const DROP_ANIMATION: DropAnimation = {
  duration: 250,
  easing: "cubic-bezier(0.32, 0.72, 0, 1)",
};

export function LinearBoard({
  issues,
  ancestors,
  cycleId,
  team,
  apiKey,
  workspaceId,
  openKey,
  onOpen,
  onChange,
  onCreated,
}: {
  issues: ReadonlyArray<LinearIssue>;
  ancestors: ReadonlyMap<string, LinearIssue>;
  cycleId: string;
  team: LinearTeam;
  apiKey: string;
  workspaceId: string;
  openKey: string | null;
  onOpen: (issue: LinearIssue) => void;
  onChange: Change;
  onCreated: (issue: LinearIssue) => void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const [dragged, setDragged] = useState<LinearIssue | null>(null);
  const [composer, setComposer] = useState<{
    open: boolean;
    stateId: string;
    cycleId: string | null;
  }>({ open: false, stateId: "", cycleId });
  const scrollerRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the opened card on screen while the issue panel slides in and narrows the board.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (openKey === null || scroller === null) return;
    const reveal = () => {
      const card = scroller.querySelector(`[data-issue="${CSS.escape(openKey)}"]`);
      if (!card) return;
      const [box, view] = [card.getBoundingClientRect(), scroller.getBoundingClientRect()];
      const gutter = 16;
      if (box.right > view.right) scroller.scrollLeft += box.right - view.right + gutter;
      else if (box.left < view.left) scroller.scrollLeft -= view.left - box.left + gutter;
    };
    reveal();
    // ponytail: follows resizes for a second, long enough for the panel animation; a later
    // resize leaves the board where the user scrolled it.
    const unobserve = observeResize(scroller, reveal);
    const stop = setTimeout(unobserve, 1000);
    return () => {
      clearTimeout(stop);
      unobserve();
    };
  }, [openKey]);
  const byId = new Map(ancestors);
  for (const issue of issues) byId.set(issue.id, issue);
  const card = (issue: LinearIssue, lifted = false) => (
    <BoardCard
      issue={issue}
      parent={issue.parentId === null ? null : (byId.get(issue.parentId) ?? null)}
      team={team}
      apiKey={apiKey}
      workspaceId={workspaceId}
      selected={openKey === issue.identifier}
      lifted={lifted}
      onOpen={() => onOpen(issue)}
      onChange={onChange}
    />
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={({ active }) =>
        setDragged(issues.find((issue) => issue.id === active.id) ?? null)
      }
      onDragCancel={() => setDragged(null)}
      onDragEnd={({ active, over }) => {
        setDragged(null);
        const issue = issues.find((candidate) => candidate.id === active.id);
        const state = team.states.find((candidate) => candidate.id === over?.id);
        if (issue && state && state.id !== issue.state.id) {
          onChange(issue, { stateId: state.id }, { state });
        }
      }}
    >
      <div
        ref={scrollerRef}
        className="flex min-h-0 flex-1 gap-2 overflow-x-auto px-(--workspace-gutter-start) pt-2 pb-4"
      >
        {boardColumns(issues, team.states).map((column) => (
          <BoardColumnView
            key={column.state.id}
            column={column}
            source={dragged?.state.id === column.state.id}
            onCreate={() => setComposer({ open: true, stateId: column.state.id, cycleId })}
          >
            {column.issues.map((issue) => (
              <DraggableCard key={issue.id} id={issue.id} identifier={issue.identifier}>
                {card(issue)}
              </DraggableCard>
            ))}
          </BoardColumnView>
        ))}
      </div>
      {/* Fixed to the viewport: a transformed or filtered ancestor would offset it. */}
      {createPortal(
        <DragOverlay dropAnimation={DROP_ANIMATION} zIndex={100}>
          {/* Cards are translucent on dark; an opaque backing keeps the lifted one solid. */}
          {dragged ? <div className="rounded-lg bg-background">{card(dragged, true)}</div> : null}
        </DragOverlay>,
        document.body,
      )}
      <LinearIssueComposer
        open={composer.open}
        stateId={composer.stateId}
        cycleId={composer.cycleId}
        team={team}
        apiKey={apiKey}
        onOpenChange={(open) => setComposer((current) => ({ ...current, open }))}
        onStateChange={(stateId) => setComposer((current) => ({ ...current, stateId }))}
        onCycleChange={(next) => setComposer((current) => ({ ...current, cycleId: next }))}
        onCreated={onCreated}
      />
    </DndContext>
  );
}

function BoardColumnView({
  column,
  source,
  onCreate,
  children,
}: {
  column: ReturnType<typeof boardColumns>[number];
  source: boolean;
  onCreate: () => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const { setNodeRef, isOver } = useDroppable({ id: column.state.id });
  const target = isOver && !source;
  return (
    <section
      ref={setNodeRef}
      className={cn(
        "group/column flex w-80 shrink-0 flex-col rounded-lg transition-colors duration-150",
        target ? "bg-foreground/6" : "bg-foreground/3",
      )}
    >
      <header className="flex items-center gap-2 pt-2 pr-2 pb-1.5 pl-3.5 text-sm font-medium">
        <StatusIcon state={column.state} />
        <span className="truncate">{column.state.name}</span>
        <Swap value={column.issues.length} className="text-muted-foreground tabular-nums">
          {column.issues.length}
        </Swap>
        <span className="min-w-0 flex-1" />
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`New issue in ${{ status: column.state.name }}`}
          onClick={onCreate}
        >
          <PlusIcon />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        {children}
        <button
          type="button"
          aria-label={gt`New issue in ${{ status: column.state.name }}`}
          onClick={onCreate}
          className="flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground/5 text-muted-foreground opacity-0 transition-[opacity,background-color,color] duration-150 group-hover/column:opacity-100 hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100"
        >
          <PlusIcon className="size-4" />
        </button>
      </div>
    </section>
  );
}

function DraggableCard({
  id,
  identifier,
  children,
}: {
  id: string;
  identifier: string;
  children: ReactNode;
}) {
  // Pointer only: the card's status menu is the keyboard way to move it.
  const { setNodeRef, listeners, isDragging } = useDraggable({ id });
  return (
    <div
      ref={setNodeRef}
      data-issue={identifier}
      {...listeners}
      className={cn("transition-opacity duration-150", isDragging && "opacity-30")}
    >
      {children}
    </div>
  );
}

function BoardCard({
  issue,
  parent,
  team,
  apiKey,
  workspaceId,
  selected,
  lifted,
  onOpen,
  onChange,
}: {
  issue: LinearIssue;
  parent: LinearIssue | null;
  team: LinearTeam;
  apiKey: string;
  workspaceId: string;
  selected: boolean;
  lifted: boolean;
  onOpen: () => void;
  onChange: Change;
}) {
  const gt = useGT();
  const priorities = usePriorities();
  const openFromCard = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (!event.currentTarget.contains(target) || target.closest("button, a")) return;
    onOpen();
  };
  return (
    <div
      className={cn(
        "group flex cursor-default flex-col gap-2 rounded-lg bg-card p-3 text-sm shadow-xs transition-colors duration-150 hover:duration-0 dark:bg-foreground/7 dark:shadow-none",
        selected
          ? "bg-accent dark:bg-foreground/12"
          : "hover:bg-accent dark:hover:bg-foreground/10",
        lifted && "scale-103 cursor-grabbing shadow-lg motion-safe:animate-lift dark:shadow-lg",
      )}
      onClick={openFromCard}
    >
      <div className="flex h-5 min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span className="shrink-0 tabular-nums">{issue.identifier}</span>
        {parent ? <span className="min-w-0 truncate">› {parent.title}</span> : null}
        <span className="min-w-0 flex-1" />
        <IssueActions
          issue={issue}
          team={team}
          apiKey={apiKey}
          workspaceId={workspaceId}
          onChange={onChange}
        />
        <PickMenu
          label={gt`Assignee`}
          shape="round"
          trigger={
            <Swap value={issue.assignee?.id ?? ""}>
              <Avatar user={issue.assignee} />
            </Swap>
          }
          items={[
            {
              key: "none",
              label: gt`Unassigned`,
              icon: <Avatar user={null} />,
              current: issue.assignee === null,
              onSelect: () => onChange(issue, { assigneeId: null }, { assignee: null }),
            },
            ...team.members.map((member) => ({
              key: member.id,
              label: member.name,
              icon: <Avatar user={member} />,
              current: member.id === issue.assignee?.id,
              onSelect: () => onChange(issue, { assigneeId: member.id }, { assignee: member }),
            })),
          ]}
        />
      </div>
      <div className="flex min-w-0 items-start gap-2">
        <span className="flex h-5 items-center">
          <PickMenu
            label={gt`Status`}
            shape="round"
            trigger={
              <Swap value={issue.state.id}>
                <StatusIcon state={issue.state} />
              </Swap>
            }
            items={orderStates(team.states).map((state) => ({
              key: state.id,
              label: state.name,
              icon: <StatusIcon state={state} />,
              current: state.id === issue.state.id,
              onSelect: () => onChange(issue, { stateId: state.id }, { state }),
            }))}
          />
        </span>
        <button
          type="button"
          onClick={onOpen}
          className="line-clamp-2 min-w-0 text-left font-medium outline-none focus-visible:underline"
        >
          {issue.title}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <PickMenu
          label={gt`Priority`}
          shape="chip"
          trigger={
            <Swap value={issue.priority}>
              <PriorityIcon priority={issue.priority} />
            </Swap>
          }
          items={priorities.map((priority) => ({
            key: String(priority.value),
            label: priority.label,
            icon: <PriorityIcon priority={priority.value} />,
            current: priority.value === issue.priority,
            onSelect: () =>
              onChange(issue, { priority: priority.value }, { priority: priority.value }),
          }))}
        />
        {issue.children.total > 0 ? (
          <Chip>
            <ProgressRing done={issue.children.done} total={issue.children.total} />
            {issue.children.done}/{issue.children.total}
          </Chip>
        ) : null}
        {issue.labels.map((label) => (
          <Chip key={label.id}>
            <span className="size-2 rounded-full" style={{ backgroundColor: label.color }} />
            {label.name}
          </Chip>
        ))}
        {issue.project ? (
          <Chip>
            <span className="size-2 rounded-sm" style={{ backgroundColor: issue.project.color }} />
            {issue.project.name}
          </Chip>
        ) : null}
        <PullRequestChip pullRequests={issue.pullRequests} workspaceId={workspaceId} />
      </div>
      <span className="text-xs text-muted-foreground">
        {gt`Created ${{ date: shortDate(issue.createdAt) }}`}
      </span>
    </div>
  );
}
