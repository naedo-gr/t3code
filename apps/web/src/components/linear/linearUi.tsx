import type { ScopedProjectRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { SquarePenIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { useEnvironments } from "~/state/environments";

import { ProjectFavicon } from "../ProjectFavicon";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { loadDescription } from "./linearApi";
import type { LinearIssue, LinearState, LinearUser } from "./linearCycle.logic";

export function usePriorities() {
  const gt = useGT();
  return [
    { value: 1, label: gt`Urgent` },
    { value: 2, label: gt`High` },
    { value: 3, label: gt`Medium` },
    { value: 4, label: gt`Low` },
    { value: 0, label: gt`No priority` },
  ];
}

const folderOf = (root: string) => root.split(/[\\/]/).filter(Boolean).slice(-2).join("/");

/** "Start thread in <last project>" plus every project, told apart by machine and folder. */
export function StartThreadItems({
  issue,
  apiKey,
  workspaceId,
}: {
  issue: Pick<LinearIssue, "id" | "identifier" | "title" | "url">;
  apiKey: string;
  workspaceId: string;
}) {
  const gt = useGT();
  const newThread = useNewThreadHandler();
  const { environments } = useEnvironments();
  const projects = useProjects()
    .filter((project) => !project.archivedAt && !project.isScratch)
    .toSorted((a, b) => a.title.localeCompare(b.title));
  const [lastProject, setLastProject] = useLocalStorage(
    `t3code:linear-thread-project:${workspaceId}`,
    "",
    Schema.String,
  );
  const keyOf = (project: (typeof projects)[number]) => `${project.environmentId}:${project.id}`;
  const last = projects.find((project) => keyOf(project) === lastProject);

  const titleCounts = new Map<string, number>();
  for (const project of projects) {
    titleCounts.set(project.title, (titleCounts.get(project.title) ?? 0) + 1);
  }
  const detailOf = (project: (typeof projects)[number]) =>
    [
      environments.length > 1
        ? environments.find((environment) => environment.environmentId === project.environmentId)
            ?.label
        : undefined,
      (titleCounts.get(project.title) ?? 0) > 1 ? folderOf(project.workspaceRoot) : undefined,
    ]
      .filter(Boolean)
      .join(" · ");

  const startThread = async (project: (typeof projects)[number]) => {
    const projectRef: ScopedProjectRef = {
      environmentId: project.environmentId,
      projectId: project.id,
    };
    setLastProject(keyOf(project));
    const description = await loadDescription(apiKey, issue.id).catch(() => "");
    const prompt = [
      `Work on Linear issue ${issue.identifier}: ${issue.title}`,
      issue.url,
      description,
    ]
      .filter(Boolean)
      .join("\n\n");
    await newThread(projectRef, { prompt });
  };

  const item = (project: (typeof projects)[number]) => (
    <MenuItem key={keyOf(project)} onClick={() => void startThread(project)}>
      <ProjectFavicon project={project} className="size-4" />
      <span className="truncate">{project.title}</span>
      {detailOf(project) ? <MenuItemDetail>{detailOf(project)}</MenuItemDetail> : null}
    </MenuItem>
  );
  const pinned = projects.filter((project) => project.pinnedAt);
  const rest = projects.filter((project) => !project.pinnedAt);

  return (
    <>
      {last ? (
        <MenuItem onClick={() => void startThread(last)}>
          <SquarePenIcon />
          {gt`Start thread in ${{ project: last.title }}`}
          {detailOf(last) ? <MenuItemDetail>{detailOf(last)}</MenuItemDetail> : null}
        </MenuItem>
      ) : null}
      <MenuSub>
        <MenuSubTrigger>
          <SquarePenIcon />
          {last ? <T>Start thread in another project</T> : <T>Start thread in…</T>}
        </MenuSubTrigger>
        <MenuSubPopup className="max-h-96">
          {pinned.length > 0 ? (
            <MenuGroup>
              <MenuGroupLabel>
                <T>Pinned</T>
              </MenuGroupLabel>
              {pinned.map(item)}
            </MenuGroup>
          ) : null}
          {pinned.length > 0 && rest.length > 0 ? <MenuSeparator /> : null}
          {rest.length > 0 ? (
            <MenuGroup>
              {pinned.length > 0 ? (
                <MenuGroupLabel>
                  <T>All projects</T>
                </MenuGroupLabel>
              ) : null}
              {rest.map(item)}
            </MenuGroup>
          ) : null}
        </MenuSubPopup>
      </MenuSub>
    </>
  );
}

/** Plays a quick swap when `value` changes, not when the row first appears. */
export function Swap({
  value,
  className,
  children,
}: {
  value: string | number;
  className?: string;
  children: ReactNode;
}) {
  const [initial] = useState(value);
  return (
    <span
      key={value}
      className={cn("flex", className, value !== initial && "motion-safe:animate-swap-in")}
    >
      {children}
    </span>
  );
}

export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function PickMenu({
  label,
  trigger,
  items,
  wide = false,
}: {
  label: string;
  trigger: ReactNode;
  /** A full-width trigger for a property row, rather than an icon button. */
  wide?: boolean;
  items: ReadonlyArray<{
    key: string;
    label: string;
    icon: ReactNode;
    current: boolean;
    onSelect: () => void;
  }>;
}) {
  return (
    <Menu>
      <MenuTrigger
        aria-label={label}
        render={
          <button
            type="button"
            className={cn(
              "flex shrink-0 items-center rounded hover:bg-accent",
              wide ? "h-7 min-w-0 flex-1 gap-2 px-1.5 text-left text-sm" : "size-6 justify-center",
            )}
          />
        }
      >
        {trigger}
      </MenuTrigger>
      <MenuPopup>
        {items.map((item) => (
          <MenuItem key={item.key} onClick={item.current ? undefined : item.onSelect}>
            {item.icon}
            <span className={cn(item.current && "font-medium")}>{item.label}</span>
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs text-muted-foreground tabular-nums",
        className,
      )}
    >
      {children}
    </span>
  );
}

export const PR_COLORS: Record<string, string> = {
  merged: "text-primary",
  closed: "text-destructive",
  open: "text-success",
};

export function PullRequestChip({ pullRequests }: { pullRequests: LinearIssue["pullRequests"] }) {
  const gt = useGT();
  const first = pullRequests[0];
  if (!first) return null;
  const color = first.draft ? "text-muted-foreground" : (PR_COLORS[first.status] ?? "");
  return (
    <a href={first.url} target="_blank" rel="noreferrer" className="shrink-0">
      <Chip className="hover:bg-accent">
        <PullRequestGlyph.pullRequest aria-hidden className={cn("size-3.5", color)} />
        {pullRequests.length === 1 ? `#${first.number}` : gt`${{ count: pullRequests.length }} PRs`}
      </Chip>
    </a>
  );
}

export function Avatar({ user }: { user: LinearUser | null }) {
  if (user?.avatarUrl) {
    return <img src={user.avatarUrl} alt={user.name} className="size-5 rounded-full" />;
  }
  return (
    <span
      aria-hidden
      className="flex size-5 items-center justify-center rounded-full border border-dashed text-3xs text-muted-foreground"
    >
      {user ? user.name.slice(0, 1) : ""}
    </span>
  );
}

/** Linear's priority marks: an alert square for urgent, one to three bars, a dash for none. */
export function PriorityIcon({ priority }: { priority: number }) {
  if (priority === 1) {
    return (
      <svg viewBox="0 0 16 16" className="size-4 text-warning" aria-hidden>
        <rect x="1" y="1" width="14" height="14" rx="3" fill="currentColor" />
        <rect x="7.25" y="4" width="1.5" height="5" rx=".75" className="fill-background" />
        <rect x="7.25" y="10.5" width="1.5" height="1.5" rx=".75" className="fill-background" />
      </svg>
    );
  }
  if (priority === 0) {
    return (
      <svg viewBox="0 0 16 16" className="size-4 text-muted-foreground" aria-hidden>
        {[2.5, 7, 11.5].map((x) => (
          <rect key={x} x={x} y="7.25" width="2" height="1.5" rx=".5" fill="currentColor" />
        ))}
      </svg>
    );
  }
  const filled = 5 - priority;
  return (
    <svg viewBox="0 0 16 16" className="size-4" aria-hidden>
      {[0, 1, 2].map((bar) => (
        <rect
          key={bar}
          x={2 + bar * 4.5}
          y={10 - bar * 3.5}
          width="3"
          height={4 + bar * 3.5}
          rx="1"
          className={bar < filled ? "fill-foreground/80" : "fill-muted-foreground/30"}
        />
      ))}
    </svg>
  );
}

/** Linear's status marks: dashed for backlog, a ring filling up as work moves on, a check when done. */
export function StatusIcon({ state }: { state: LinearState }) {
  const color = state.color;
  if (state.type === "completed" || state.type === "canceled") {
    return (
      <svg viewBox="0 0 16 16" className="size-4 shrink-0" aria-label={state.name}>
        <circle cx="8" cy="8" r="7" fill={color} />
        {state.type === "completed" ? (
          <path d="M5 8.2l2 2 4-4.2" className="stroke-background" strokeWidth="1.6" fill="none" />
        ) : (
          <path d="M5.5 5.5l5 5m0-5l-5 5" className="stroke-background" strokeWidth="1.6" />
        )}
      </svg>
    );
  }
  const fill = state.type === "started" ? (state.position > 100 ? 0.75 : 0.5) : 0;
  return (
    <svg viewBox="0 0 16 16" className="size-4 shrink-0" aria-label={state.name}>
      <circle
        cx="8"
        cy="8"
        r="6.25"
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeDasharray={state.type === "backlog" || state.type === "triage" ? "2 2" : undefined}
      />
      {fill > 0 ? (
        <circle
          cx="8"
          cy="8"
          r="1.75"
          fill="none"
          stroke={color}
          strokeWidth="3.5"
          strokeDasharray={`${fill * 11} 11`}
          transform="rotate(-90 8 8)"
        />
      ) : null}
    </svg>
  );
}

export function ProgressRing({ done, total }: { done: number; total: number }) {
  const length = 2 * Math.PI * 5;
  return (
    <svg viewBox="0 0 14 14" className="size-3.5 -rotate-90" aria-hidden>
      <circle
        cx="7"
        cy="7"
        r="5"
        fill="none"
        strokeWidth="2"
        className="stroke-muted-foreground/30"
      />
      <circle
        cx="7"
        cy="7"
        r="5"
        fill="none"
        strokeWidth="2"
        strokeDasharray={`${(done / total) * length} ${length}`}
        className="stroke-primary"
      />
    </svg>
  );
}
