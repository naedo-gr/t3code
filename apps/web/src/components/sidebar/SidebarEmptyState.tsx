import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import type { ComponentType, ReactNode } from "react";

import { cn } from "~/lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { ProjectFavicon } from "../ProjectFavicon";

const FAN = ["-rotate-12 -translate-x-5", "rotate-12 translate-x-5", ""] as const;

function Tile(props: { className?: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "grid size-14 place-items-center rounded-2xl border border-sidebar-border bg-linear-to-b from-sidebar-control-surface to-sidebar shadow-lg shadow-black/40",
        props.className,
      )}
    >
      {props.children}
    </span>
  );
}

function ProjectMark(props: { projects: ReadonlyArray<SidebarProjectSnapshot> }) {
  // Fan up to three tiles; the first project sits on top, in the middle.
  const shown = props.projects.slice(0, 3);
  const ordered = shown.length > 1 ? [...shown.slice(1), shown[0]!] : shown;
  const offset = FAN.length - ordered.length;
  return (
    <div className="relative grid size-14 place-items-center">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 scale-[2.2] opacity-35 blur-2xl saturate-200"
      >
        <ProjectFavicon
          project={shown[0]!}
          fallbackProjects={groupIconFallbacks(shown[0]!.memberProjects, shown[0]!)}
          className="size-full"
        />
      </span>
      {ordered.map((project, index) => (
        <Tile
          key={`${project.environmentId}:${project.workspaceRoot}`}
          className={cn("absolute", FAN[offset + index], index < ordered.length - 1 && "scale-90")}
        >
          <ProjectFavicon
            project={project}
            fallbackProjects={groupIconFallbacks(project.memberProjects, project)}
            className="size-7"
          />
        </Tile>
      ))}
    </div>
  );
}

export function SidebarEmptyState(props: {
  projects?: ReadonlyArray<SidebarProjectSnapshot>;
  icon?: ComponentType<{ className?: string }>;
  title: ReactNode;
  description: ReactNode;
  children?: ReactNode;
}) {
  const Icon = props.icon;
  return (
    <div className="flex flex-col items-center px-4 pt-16 pb-8 text-center">
      {props.projects && props.projects.length > 0 ? (
        <ProjectMark projects={props.projects} />
      ) : Icon ? (
        <Tile>
          <Icon className="size-6 text-sidebar-muted-foreground" />
        </Tile>
      ) : null}
      <p className="mt-6 text-sm font-semibold text-sidebar-foreground">{props.title}</p>
      <p className="mt-1 max-w-56 text-xs text-balance text-sidebar-muted-foreground">
        {props.description}
      </p>
      {props.children ? (
        <div className="mt-5 flex flex-col items-center gap-1.5">{props.children}</div>
      ) : null}
    </div>
  );
}
