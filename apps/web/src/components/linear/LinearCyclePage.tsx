import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronRightIcon,
  KanbanIcon,
  ListIcon,
  MoreHorizontalIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { PanelLayoutControls } from "~/components/chat/PanelLayoutControls";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "~/components/chat/composerFocusRedirect";
import { RightPanelTabs, type RightPanelTabsHandle } from "~/components/RightPanelTabs";

import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useLocalStorage, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { usePanelAnimationSettings, usePanelPresence } from "~/panelAnimations";
import {
  linearPanelRef,
  selectSelectedRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { isRightPanelShortcutBlockedByContextMenu } from "~/shortcuts/rightPanelShortcuts";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { LinearIcon } from "../Icons";
import { PullRequestDetailPanel } from "../pullRequest/PullRequestDetailPanel";
import { PullRequestMarkdownPanelContext } from "../pullRequest/PullRequestMarkdown";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import {
  LINEAR_KEY_STORAGE,
  loadCycle,
  loadTeams,
  loadWorkspace,
  updateIssue,
  type LinearCycle,
  type LinearIssueUpdate,
  type LinearTeam,
  type LinearWorkspaceInfo,
} from "./linearApi";
import { groupCycleIssues, orderStates, type LinearIssue } from "./linearCycle.logic";
import { LinearBoard } from "./LinearBoard";
import {
  LINEAR_WORKSPACES_STORAGE,
  LinearWorkspaces,
  NO_WORKSPACES,
  rememberWorkspace,
  type LinearWorkspace,
} from "./linearWorkspaces";
import { LinearIssuePanel, type LinearIssueLink } from "./LinearIssuePanel";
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

const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_RECORD = {} as const;
const EMPTY_MAP = new Map<string, string>();

function getShortcutContext() {
  return {
    terminalFocus: isTerminalFocused(),
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

type CycleData = Awaited<ReturnType<typeof loadCycle>> & { readonly cycleId: string };

const CycleTabChoice = Schema.Literals(["current", "next"]);
const ViewChoice = Schema.Literals(["list", "board"]);
const CRUMB =
  "-mx-1.5 flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 transition-colors duration-150 hover:bg-foreground/6 hover:text-foreground hover:duration-0 [-webkit-app-region:no-drag]";
const teamStorage = (workspaceId: string) => `t3code:linear-team:${workspaceId}`;

export function LinearCyclePage() {
  const gt = useGT();
  const [workspaces, setWorkspaces] = useLocalStorage(
    LINEAR_WORKSPACES_STORAGE,
    NO_WORKSPACES,
    LinearWorkspaces,
  );
  const [activeId, setActiveId] = useLocalStorage("t3code:linear-workspace", "", Schema.String);
  const [legacyKey] = useLocalStorage(LINEAR_KEY_STORAGE, "", Schema.String);
  const [adding, setAdding] = useState(false);
  const workspace =
    workspaces.find((candidate) => candidate.id === activeId) ?? workspaces[0] ?? null;
  const workspaceId = workspace?.id ?? "";
  const key = workspace?.key ?? "";
  const [teamId] = useLocalStorage(teamStorage(workspaceId), "", Schema.String);
  const [which, setWhich] = useLocalStorage(
    `t3code:linear-cycle:${workspaceId}`,
    "current",
    CycleTabChoice,
  );
  const [view, setView] = useLocalStorage("t3code:linear-view", "list", ViewChoice);
  const [teamsByWorkspace, setTeamsByWorkspace] = useState<
    Readonly<Record<string, readonly LinearTeam[]>>
  >({});
  const [teamErrors, setTeamErrors] = useState<Readonly<Record<string, string>>>({});
  const [infoByWorkspace, setInfoByWorkspace] = useState<
    Readonly<Record<string, LinearWorkspaceInfo>>
  >({});
  const logoOf = (candidate: LinearWorkspace, className?: string) => (
    <WorkspaceLogo
      className={className}
      key={infoByWorkspace[candidate.id]?.logoUrl ?? "none"}
      name={infoByWorkspace[candidate.id]?.name ?? candidate.name}
      logoUrl={infoByWorkspace[candidate.id]?.logoUrl ?? null}
    />
  );
  const teams = teamsByWorkspace[workspaceId] ?? null;
  const [data, setData] = useState<CycleData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());

  const team = teams?.find((candidate) => candidate.id === teamId) ?? teams?.[0] ?? null;
  const cycle = team ? (which === "current" ? team.current : team.next) : null;

  const addWorkspace = (added: LinearWorkspaceInfo) => {
    setWorkspaces((current) => [
      ...current.filter((candidate) => candidate.id !== added.id),
      { id: added.id, name: added.name, key: added.key, urlKey: added.urlKey },
    ]);
    setActiveId(added.id);
    setAdding(false);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the one key older builds saved into the workspace list
  useEffect(() => {
    if (!legacyKey) return;
    let live = true;
    loadWorkspace(legacyKey).then(
      (added) => {
        if (!live) return;
        writeLocalStorageValue(
          LINEAR_WORKSPACES_STORAGE,
          (current) => [
            ...current.filter((candidate) => candidate.id !== added.id),
            { id: added.id, name: added.name, key: added.key, urlKey: added.urlKey },
          ],
          NO_WORKSPACES,
          LinearWorkspaces,
        );
        writeLocalStorageValue(LINEAR_KEY_STORAGE, "", "", Schema.String);
      },
      (cause: Error) => {
        if (!live) return;
        setError(cause.message);
        writeLocalStorageValue(LINEAR_KEY_STORAGE, "", "", Schema.String);
      },
    );
    return () => {
      live = false;
    };
  }, [legacyKey]);

  // Every workspace's teams load up front, so the switcher lists them and switching is instant.
  const workspaceKeys = workspaces
    .map((candidate) => `${candidate.id} ${candidate.key}`)
    .join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each workspace's teams from Linear's API when the keys change
  useEffect(() => {
    let live = true;
    for (const line of workspaceKeys.split("\n").filter(Boolean)) {
      const [id = "", apiKey = ""] = line.split(" ");
      loadTeams(apiKey).then(
        (next) => live && setTeamsByWorkspace((current) => ({ ...current, [id]: next })),
        (cause: Error) => live && setTeamErrors((current) => ({ ...current, [id]: cause.message })),
      );
      loadWorkspace(apiKey).then(
        (info) => {
          rememberWorkspace(info);
          if (live) setInfoByWorkspace((current) => ({ ...current, [id]: info }));
        },
        () => undefined,
      );
    }
    return () => {
      live = false;
    };
  }, [workspaceKeys]);

  const cycleId = cycle?.id ?? null;
  const request = `${cycleId}:${refresh}`;
  const loading = cycleId !== null && loaded !== request;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the cycle from Linear's API when it changes or after a write
  useEffect(() => {
    if (!key || cycleId === null) return;
    let live = true;
    loadCycle(key, cycleId).then(
      (next) => {
        if (!live) return;
        setData({ ...next, cycleId });
        setError(null);
        setLoaded(request);
      },
      (cause: Error) => {
        if (!live) return;
        setError(cause.message);
        setLoaded(request);
      },
    );
    return () => {
      live = false;
    };
  }, [key, cycleId, request]);

  const shown = data !== null && data.cycleId === cycleId ? data : null;
  const groups = shown && team ? groupCycleIssues(shown.issues, shown.ancestors, team.states) : [];

  const change = (issue: LinearIssue, input: LinearIssueUpdate, patch: Partial<LinearIssue>) => {
    setData((current) =>
      current === null
        ? current
        : {
            ...current,
            issues: current.issues.flatMap((candidate) =>
              candidate.id !== issue.id
                ? [candidate]
                : input.cycleId !== undefined && input.cycleId !== current.cycleId
                  ? []
                  : [{ ...candidate, ...patch }],
            ),
          },
    );
    updateIssue(key, issue.id, input)
      .catch((cause: Error) =>
        toastManager.add({
          type: "error",
          title: gt`Could not update ${{ issue: issue.identifier }}`,
          description: cause.message,
        }),
      )
      .finally(() => setRefresh((count) => count + 1));
  };

  const created = (issue: LinearIssue) => {
    setData((current) =>
      current === null || issue.cycleId !== current.cycleId
        ? current
        : { ...current, issues: [...current.issues, issue] },
    );
    setRefresh((count) => count + 1);
    const toast = toastManager.add({
      type: "success",
      title: gt`Created ${{ issue: issue.identifier }}`,
      description: issue.title,
      actionProps: {
        children: gt({ context: "verb, opens the new issue" })`Open`,
        onClick: () => {
          toastManager.close(toast);
          openIssue(issue);
        },
      },
    });
  };

  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { environments } = useEnvironments();
  const environmentId = usePrimaryEnvironmentId() ?? environments[0]?.environmentId ?? null;
  const panelRef = linearPanelRef(workspaceId);
  const panelState = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, panelRef),
  );
  const selectedSurface = useRightPanelStore((state) =>
    selectSelectedRightPanelSurface(state.byThreadKey, panelRef),
  );
  const panelSurface =
    selectedSurface?.kind === "issue" || selectedSurface?.kind === "pull-request"
      ? selectedSurface
      : null;
  const { active: panelAnimationsActive, durationMs } = usePanelAnimationSettings();
  const presence = usePanelPresence(
    panelState.isOpen && panelSurface !== null,
    { activeSurface: panelSurface, surfaces: panelState.surfaces },
    panelAnimationsActive,
    panelRef.threadId,
    durationMs,
  );
  const renderedSurface = presence.value?.activeSurface ?? null;
  const openIssue = (link: LinearIssueLink) =>
    useRightPanelStore.getState().openIssue(panelRef, {
      projectId: "linear",
      tracker: "linear-direct",
      scope: team?.key ?? "linear",
      key: link.identifier,
      url: link.url,
    });
  const closeSurfaces = (surfaces: readonly RightPanelSurface[]) =>
    useRightPanelStore.getState().closeSurfaces(
      panelRef,
      surfaces.map((surface) => surface.id),
    );
  const toggleRightPanel = () => {
    if (panelState.isOpen) useRightPanelStore.getState().close(panelRef);
    else if (panelSurface !== null) useRightPanelStore.getState().show(panelRef);
  };

  const rightPanelTabsRef = useRef<RightPanelTabsHandle>(null);
  const onRightPanelKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || isCommandPaletteOpen() || panelSurface === null) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: { ...getShortcutContext(), rightPanelOpen: panelState.isOpen },
    });
    if (command === "rightPanel.close" && !panelState.isOpen) return;
    if (command !== "rightPanel.toggle" && command !== "rightPanel.close") return;
    if (isRightPanelShortcutBlockedByContextMenu(command)) return;
    if (document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (command === "rightPanel.close") {
      if (!rightPanelTabsRef.current?.closeSelectedTabs()) closeSurfaces([panelSurface]);
    } else toggleRightPanel();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the document right panel shortcut
  useEffect(() => {
    document.addEventListener("keydown", onRightPanelKeyDown);
    return () => document.removeEventListener("keydown", onRightPanelKeyDown);
  }, []);
  const openKey = panelState.isOpen && panelSurface?.kind === "issue" ? panelSurface.key : null;

  if (legacyKey) return <SidebarInset className="h-dvh" />;
  if (workspace === null || adding) {
    return (
      <LinearKeyForm
        error={error}
        onAdded={addWorkspace}
        onCancel={workspace === null ? null : () => setAdding(false)}
      />
    );
  }

  const selectTeam = (target: LinearWorkspace, id: string) => {
    writeLocalStorageValue(teamStorage(target.id), id, "", Schema.String);
    setActiveId(target.id);
  };
  const shownError = error ?? teamErrors[workspaceId] ?? null;

  return (
    <SidebarInset
      {...workspaceAreaProps("linear", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls={!panelState.isOpen}
            className="relative bg-background"
          >
            <WorkspaceBreadcrumb ariaLabel={gt`Linear breadcrumb`}>
              <WorkspaceBreadcrumbItem current={team === null}>
                <Menu>
                  <MenuTrigger
                    aria-label={gt`Switch Linear workspace`}
                    render={<button type="button" className={CRUMB} />}
                  >
                    {logoOf(workspace, "size-4")}
                    <span className="truncate">{workspace.name}</span>
                  </MenuTrigger>
                  <MenuPopup align="start">
                    <div className="min-w-60">
                      <MenuGroup>
                        <MenuGroupLabel>
                          <T>Workspaces</T>
                        </MenuGroupLabel>
                        {workspaces.map((candidate) => (
                          <MenuItem key={candidate.id} onClick={() => setActiveId(candidate.id)}>
                            {logoOf(candidate)}
                            <span className="truncate">{candidate.name}</span>
                            {candidate.id === workspaceId ? (
                              <MenuItemDetail>
                                <CheckIcon aria-hidden className="size-4" />
                              </MenuItemDetail>
                            ) : null}
                          </MenuItem>
                        ))}
                      </MenuGroup>
                      <MenuSeparator />
                      <MenuItem onClick={() => setAdding(true)}>
                        <PlusIcon />
                        <T>Add workspace…</T>
                      </MenuItem>
                    </div>
                  </MenuPopup>
                </Menu>
              </WorkspaceBreadcrumbItem>
              {team ? (
                <>
                  <WorkspaceBreadcrumbSeparator />
                  <WorkspaceBreadcrumbItem current>
                    <Menu>
                      <MenuTrigger
                        aria-label={gt`Switch Linear team`}
                        render={<button type="button" className={CRUMB} />}
                      >
                        <h1 className="truncate">{team.name}</h1>
                      </MenuTrigger>
                      <MenuPopup align="start">
                        <div className="min-w-60">
                          <MenuGroup>
                            <MenuGroupLabel>
                              {gt`Teams in ${{ workspace: workspace.name }}`}
                            </MenuGroupLabel>
                            {(teams ?? []).map((option) => (
                              <MenuItem
                                key={option.id}
                                onClick={() => selectTeam(workspace, option.id)}
                              >
                                <span className="flex h-5 min-w-8 shrink-0 items-center justify-center rounded bg-muted px-1 text-3xs font-medium text-muted-foreground">
                                  {option.key}
                                </span>
                                <span className="truncate">{option.name}</span>
                                {option.id === team.id ? (
                                  <MenuItemDetail>
                                    <CheckIcon aria-hidden className="size-4" />
                                  </MenuItemDetail>
                                ) : null}
                              </MenuItem>
                            ))}
                          </MenuGroup>
                        </div>
                      </MenuPopup>
                    </Menu>
                  </WorkspaceBreadcrumbItem>
                </>
              ) : teams === null ? (
                <>
                  <WorkspaceBreadcrumbSeparator />
                  <WorkspaceBreadcrumbItem>
                    {teamErrors[workspaceId] ?? <T>Loading teams…</T>}
                  </WorkspaceBreadcrumbItem>
                </>
              ) : null}
            </WorkspaceBreadcrumb>
            <div className="min-w-0 flex-1" />
            <div
              className="flex items-center gap-1 [-webkit-app-region:no-drag]"
              data-workspace-titlebar-controls
            >
              {loading ? <Spinner className="size-4" /> : null}
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={gt`Refresh`}
                onClick={() => setRefresh((count) => count + 1)}
              >
                <RefreshCwIcon />
              </Button>
              <Menu>
                <MenuTrigger
                  render={<Button size="icon-sm" variant="ghost" aria-label={gt`Linear options`} />}
                >
                  <MoreHorizontalIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem
                    variant="destructive"
                    onClick={() => {
                      setWorkspaces((current) =>
                        current.filter((candidate) => candidate.id !== workspaceId),
                      );
                      setActiveId("");
                    }}
                  >
                    <Trash2Icon />
                    {gt`Remove ${{ workspace: workspace.name }} from this device`}
                  </MenuItem>
                </MenuPopup>
              </Menu>
              <PanelLayoutControls
                showTerminalControl={false}
                showThreadPanelControl={false}
                terminalAvailable={false}
                terminalOpen={false}
                terminalShortcutLabel={null}
                threadPanelOpen={false}
                threadPanelPresentation="inline"
                threadPanelShortcutLabel={null}
                onToggleThreadPanel={() => undefined}
                rightPanelAvailable={panelSurface !== null}
                rightPanelOpen={panelState.isOpen}
                rightPanelShortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggle")}
                rightPanelUnavailableLabel={gt`Select an issue first`}
                onToggleTerminal={() => undefined}
                onToggleRightPanel={toggleRightPanel}
              />
            </div>
          </WorkspacePageHeader>

          <div className="flex items-center gap-1 border-b px-(--workspace-gutter-start) pb-2">
            {/* Equal columns let the highlight slide by its own width, without measuring. */}
            <div className="relative inline-grid grid-cols-2">
              <span
                aria-hidden
                className={cn(
                  "absolute inset-y-0 left-0 w-1/2 rounded-md bg-foreground/8 transition-transform duration-250 ease-drawer motion-reduce:transition-none",
                  which === "next" && "translate-x-full",
                )}
              />
              <CycleTab
                active={which === "current"}
                label={gt`Current`}
                cycle={team?.current ?? null}
                onClick={() => setWhich("current")}
              />
              <CycleTab
                active={which === "next"}
                label={gt`Next`}
                cycle={team?.next ?? null}
                onClick={() => setWhich("next")}
              />
            </div>
            <div className="min-w-0 flex-1" />
            <div className="relative inline-grid grid-cols-2">
              <span
                aria-hidden
                className={cn(
                  "absolute inset-y-0 left-0 w-1/2 rounded-md bg-foreground/8 transition-transform duration-250 ease-drawer motion-reduce:transition-none",
                  view === "board" && "translate-x-full",
                )}
              />
              <ViewTab active={view === "list"} label={gt`List`} onClick={() => setView("list")}>
                <ListIcon className="size-4" />
              </ViewTab>
              <ViewTab active={view === "board"} label={gt`Board`} onClick={() => setView("board")}>
                <KanbanIcon className="size-4" />
              </ViewTab>
            </div>
            {shown ? (
              <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                {gt`${{ count: shown.issues.length }} issues`}
              </span>
            ) : null}
          </div>

          <div
            className={cn(
              "min-h-0 flex-1",
              view === "board" && shown && team ? "flex flex-col" : "overflow-y-auto pb-8",
            )}
          >
            {shownError ? <p className="px-6 py-4 text-sm text-destructive">{shownError}</p> : null}
            {team && cycle === null ? (
              <p className="px-6 py-8 text-sm text-muted-foreground">
                {which === "current" ? <T>No cycle is running.</T> : <T>No next cycle yet.</T>}
              </p>
            ) : null}
            {shown && team && view === "board" ? (
              <div
                key={`${workspaceId}:${shown.cycleId}:board`}
                className="flex min-h-0 flex-1 flex-col motion-safe:animate-reveal"
              >
                <LinearBoard
                  issues={shown.issues}
                  ancestors={shown.ancestors}
                  cycleId={shown.cycleId}
                  team={team}
                  apiKey={key}
                  workspaceId={workspaceId}
                  openKey={openKey}
                  onOpen={openIssue}
                  onChange={change}
                  onCreated={created}
                />
              </div>
            ) : null}
            {shown && view === "list" && groups.length === 0 ? (
              <p className="px-6 py-8 text-sm text-muted-foreground">
                <T>No issues in this cycle yet.</T>
              </p>
            ) : null}
            {loading && !shown ? <ListSkeleton /> : null}
            <div
              key={`${workspaceId}:${shown?.cycleId ?? ""}`}
              className="motion-safe:animate-reveal"
            >
              {team && view === "list"
                ? groups.map((group) => {
                    const finished =
                      group.state.type === "completed" || group.state.type === "canceled";
                    const open = finished === toggled.has(group.state.id);
                    return (
                      <section key={group.state.id}>
                        <button
                          type="button"
                          className="sticky top-0 z-10 flex w-full items-center gap-2 border-b bg-muted/60 px-4 py-1.5 text-left text-sm font-medium backdrop-blur hover:bg-muted"
                          aria-expanded={open}
                          onClick={() =>
                            setToggled((current) => {
                              const next = new Set(current);
                              if (!next.delete(group.state.id)) next.add(group.state.id);
                              return next;
                            })
                          }
                        >
                          <ChevronRightIcon
                            aria-hidden
                            className={cn(
                              "size-3.5 text-muted-foreground transition-transform duration-150 ease-drawer motion-reduce:transition-none",
                              open && "rotate-90",
                            )}
                          />
                          <StatusIcon state={group.state} />
                          {group.state.name}
                          <span className="text-muted-foreground tabular-nums">{group.count}</span>
                        </button>
                        {open ? (
                          <div className="motion-safe:animate-step-in">
                            {group.rows.map((row) => (
                              <IssueRow
                                key={`${group.state.id}:${row.issue.id}`}
                                issue={row.issue}
                                depth={row.depth}
                                context={row.context}
                                team={team}
                                apiKey={key}
                                workspaceId={workspaceId}
                                selected={openKey === row.issue.identifier}
                                onOpen={() => openIssue(row.issue)}
                                onChange={change}
                              />
                            ))}
                          </div>
                        ) : null}
                      </section>
                    );
                  })
                : null}
            </div>
          </div>
        </div>

        {presence.present && renderedSurface && environmentId !== null ? (
          <RightPanelTabs
            ref={rightPanelTabsRef}
            mode="inline"
            open={panelState.isOpen}
            keybindings={keybindings}
            getShortcutContext={getShortcutContext}
            widthStorageKey="t3code:linear-panel-width"
            defaultWidth={
              typeof window === "undefined" ? 560 : Math.floor(window.innerWidth * 0.42)
            }
            surfaces={presence.value?.surfaces ?? []}
            environmentId={environmentId}
            activeSurfaceId={renderedSurface.id}
            pendingSurfaceIds={EMPTY_SET}
            previewSessions={EMPTY_RECORD}
            desktopByTabId={EMPTY_RECORD}
            terminalLabelsById={EMPTY_MAP}
            onActivate={(surface) =>
              useRightPanelStore.getState().activateSurface(panelRef, surface.id)
            }
            onCloseSurface={(surface) => closeSurfaces([surface])}
            onCloseSelectedSurfaces={closeSurfaces}
            onCloseOtherSurfaces={(surface) =>
              useRightPanelStore.getState().closeOtherSurfaces(panelRef, surface.id)
            }
            onCloseSurfacesToRight={(surface) =>
              useRightPanelStore.getState().closeSurfacesToRight(panelRef, surface.id)
            }
            onCloseAllSurfaces={() => useRightPanelStore.getState().closeAllSurfaces(panelRef)}
            onMoveSurfaces={(surfaceIds, targetId) =>
              useRightPanelStore.getState().moveSurfaces(panelRef, surfaceIds, targetId)
            }
            onCopyFilePath={() => undefined}
            onAddBrowser={() => undefined}
            onAddBrowserInProfile={() => undefined}
            onAddTerminal={() => undefined}
            onAddDiff={() => undefined}
            onAddFiles={() => undefined}
            onAddPullRequest={() => undefined}
            onAddPullRequests={() => undefined}
            onAddDevice={() => undefined}
            browserAvailable={false}
            terminalAvailable={false}
            diffAvailable={false}
            filesAvailable={false}
            pullRequestAvailable={false}
            pullRequestsAvailable={false}
            deviceAvailable={false}
          >
            <PullRequestMarkdownPanelContext value={panelRef}>
              {renderedSurface.kind === "issue" ? (
                <LinearIssuePanel
                  key={renderedSurface.id}
                  apiKey={key}
                  workspaceId={workspaceId}
                  identifier={renderedSurface.key}
                  team={team}
                  environmentId={environmentId}
                  revision={refresh}
                  onChanged={() => setRefresh((count) => count + 1)}
                  onOpenIssue={openIssue}
                />
              ) : renderedSurface.kind === "pull-request" ? (
                <PullRequestDetailPanel
                  key={renderedSurface.id}
                  getShortcutContext={getShortcutContext}
                  shortcutsEnabled={panelSurface?.id === renderedSurface.id}
                  environmentId={(renderedSurface.environmentId as EnvironmentId) ?? environmentId}
                  reference={{
                    projectId: renderedSurface.projectId as ProjectId,
                    repository: renderedSurface.repository,
                    number: renderedSurface.number,
                    ...(renderedSurface.host ? { host: renderedSurface.host } : {}),
                  }}
                />
              ) : null}
            </PullRequestMarkdownPanelContext>
          </RightPanelTabs>
        ) : null}
      </div>
    </SidebarInset>
  );
}

function WorkspaceLogo({
  name,
  logoUrl,
  className,
}: {
  name: string;
  logoUrl: string | null;
  className?: string | undefined;
}) {
  const [failed, setFailed] = useState(false);
  if (logoUrl && !failed) {
    return (
      <img
        src={logoUrl}
        alt=""
        className={cn("size-5 shrink-0 rounded-md object-cover", className)}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground",
        className,
      )}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function LinearKeyForm({
  error,
  onAdded,
  onCancel,
}: {
  error: string | null;
  onAdded: (workspace: LinearWorkspaceInfo) => void;
  onCancel: (() => void) | null;
}) {
  const gt = useGT();
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const submit = () => {
    const key = value.trim();
    if (!key || pending) return;
    setPending(true);
    loadWorkspace(key)
      .then(onAdded, (cause: Error) => setFailure(cause.message))
      .finally(() => setPending(false));
  };
  const message = failure ?? error;
  return (
    <SidebarInset className="h-dvh min-h-0 items-center justify-center">
      <form
        className="flex w-full max-w-md flex-col gap-3 p-6"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <h1 className="flex items-center gap-2 text-lg font-medium">
          <LinearIcon aria-hidden className="size-5" />
          {onCancel ? <T>Add a Linear workspace</T> : <T>Connect Linear</T>}
        </h1>
        <p className="text-sm text-muted-foreground">
          <T>
            Paste a personal API key from the workspace's Settings, Security & access. Each
            workspace needs its own key. Keys stay on this device.
          </T>
        </p>
        <Input
          type="password"
          autoFocus
          placeholder="lin_api_…"
          aria-label={gt`Linear API key`}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        {message ? <p className="text-sm text-destructive">{message}</p> : null}
        <div className="flex justify-end gap-2">
          {onCancel ? (
            <Button type="button" variant="ghost" onClick={onCancel}>
              <T>Cancel</T>
            </Button>
          ) : null}
          <Button type="submit" disabled={!value.trim() || pending}>
            {pending ? <Spinner /> : null}
            <T>Connect</T>
          </Button>
        </div>
      </form>
    </SidebarInset>
  );
}

// Static on purpose: a looping shimmer repaints every frame for as long as Linear is slow.
function ListSkeleton() {
  return (
    <div aria-hidden className="flex flex-col">
      {[64, 48, 72, 56, 40, 60].map((width) => (
        <div key={width} className="flex h-10 items-center gap-3 border-b border-border/50 px-4">
          <span className="size-4 rounded bg-foreground/6" />
          <span className="h-2.5 w-12 rounded bg-foreground/6" />
          <span className="size-4 rounded-full bg-foreground/6" />
          <span className="h-2.5 rounded bg-foreground/6" style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}

function CycleTab({
  active,
  label,
  cycle,
  onClick,
}: {
  active: boolean;
  label: string;
  cycle: LinearCycle | null;
  onClick: () => void;
}) {
  const gt = useGT();
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "relative flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1 text-sm transition-colors duration-150 hover:duration-0",
        active
          ? "text-foreground"
          : "text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
      )}
    >
      <span className="font-medium">{label}</span>
      {cycle ? (
        <span className="truncate text-xs text-muted-foreground">
          {cycle.name ?? gt`Cycle ${{ number: cycle.number }}`} · {shortDate(cycle.startsAt)} –{" "}
          {shortDate(cycle.endsAt)}
        </span>
      ) : null}
    </button>
  );
}

function ViewTab({
  active,
  label,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "relative flex size-7 cursor-pointer items-center justify-center rounded-md transition-colors duration-150 hover:duration-0",
        active
          ? "text-foreground"
          : "text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function IssueRow({
  issue,
  depth,
  context,
  team,
  apiKey,
  workspaceId,
  selected,
  onOpen,
  onChange,
}: {
  issue: LinearIssue;
  depth: number;
  context: boolean;
  team: LinearTeam;
  apiKey: string;
  workspaceId: string;
  selected: boolean;
  onOpen: () => void;
  onChange: (issue: LinearIssue, input: LinearIssueUpdate, patch: Partial<LinearIssue>) => void;
}) {
  const gt = useGT();
  const priorities = usePriorities();
  // Menus portal out of the row but their clicks still bubble here, so only the row's own
  // non-interactive area opens the issue.
  const openFromRow = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (!event.currentTarget.contains(target) || target.closest("button, a")) return;
    onOpen();
  };
  return (
    <div
      className={cn(
        "group flex h-10 cursor-default items-center gap-2 border-b border-border/50 pr-3 text-sm transition-colors duration-150 hover:duration-0",
        selected ? "bg-foreground/10" : "hover:bg-foreground/6",
        context && "text-muted-foreground",
      )}
      style={{ paddingLeft: `${16 + depth * 20}px` }}
      onClick={openFromRow}
    >
      <PickMenu
        label={gt`Priority`}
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
      <span className="w-16 shrink-0 text-xs text-muted-foreground tabular-nums">
        {issue.identifier}
      </span>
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
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "min-w-0 flex-1 truncate text-left outline-none focus-visible:underline",
          !context && "font-medium",
        )}
      >
        {issue.title}
      </button>
      {issue.children.total > 0 ? (
        <Chip>
          <ProgressRing done={issue.children.done} total={issue.children.total} />
          {issue.children.done}/{issue.children.total}
        </Chip>
      ) : null}
      {issue.labels.slice(0, 2).map((label) => (
        <Chip key={label.id} className="hidden xl:inline-flex">
          <span className="size-2 rounded-full" style={{ backgroundColor: label.color }} />
          {label.name}
        </Chip>
      ))}
      <PullRequestChip pullRequests={issue.pullRequests} workspaceId={workspaceId} />
      {issue.project ? (
        <Chip className="hidden lg:inline-flex">
          <span className="size-2 rounded-sm" style={{ backgroundColor: issue.project.color }} />
          {issue.project.name}
        </Chip>
      ) : null}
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
      <span className="hidden w-12 shrink-0 text-right text-xs text-muted-foreground sm:inline">
        {shortDate(issue.createdAt)}
      </span>
      <IssueActions
        issue={issue}
        team={team}
        apiKey={apiKey}
        workspaceId={workspaceId}
        onChange={onChange}
      />
    </div>
  );
}
