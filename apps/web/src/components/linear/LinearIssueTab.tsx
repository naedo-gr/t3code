import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { T } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import type { RightPanelSurface } from "~/rightPanelStore";

import { PullRequestMarkdownPanelContext } from "../pullRequest/PullRequestMarkdown";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { loadTeams, loadWorkspace, type LinearTeam } from "./linearApi";
import { LinearIssuePanel } from "./LinearIssuePanel";
import {
  LINEAR_WORKSPACES_STORAGE,
  LinearWorkspaces,
  NO_WORKSPACES,
  openLinearIssue,
  rememberWorkspace,
  sameUrlKey,
} from "./linearWorkspaces";

/** A Linear issue opened from a thread. `surface.scope` is the workspace's name in the link. */
export default function LinearIssueTab({
  surface,
  panelRef,
  environmentId,
}: {
  surface: Extract<RightPanelSurface, { kind: "issue" }>;
  panelRef: ScopedThreadRef;
  environmentId: EnvironmentId;
}) {
  const [workspaces] = useLocalStorage(LINEAR_WORKSPACES_STORAGE, NO_WORKSPACES, LinearWorkspaces);
  const workspace = workspaces.find(({ urlKey }) => sameUrlKey(urlKey, surface.scope));
  const apiKey = workspace?.key ?? "";
  const unnamedKeys = workspace
    ? ""
    : workspaces.flatMap(({ key, urlKey }) => (urlKey === undefined ? [key] : [])).join("\n");
  const [error, setError] = useState<string | null>(null);
  const [team, setTeam] = useState<LinearTeam | null>(null);
  const [revision, setRevision] = useState(0);
  const teamKey = surface.key.split("-")[0] ?? "";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks Linear what links call the workspaces saved before that was stored
  useEffect(() => {
    let live = true;
    for (const key of unnamedKeys.split("\n").filter(Boolean)) {
      loadWorkspace(key).then(rememberWorkspace, (cause: Error) => live && setError(cause.message));
    }
    return () => {
      live = false;
    };
  }, [unnamedKeys]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the issue's team from Linear's API for its statuses and members
  useEffect(() => {
    if (!apiKey) return;
    let live = true;
    loadTeams(apiKey, teamKey).then(
      ([next]) => live && setTeam(next ?? null),
      // The issue still reads without its team; the panel reports its own failures.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [apiKey, teamKey]);

  if (workspace) {
    return (
      <PullRequestMarkdownPanelContext value={panelRef}>
        <LinearIssuePanel
          apiKey={apiKey}
          workspaceId={workspace.id}
          identifier={surface.key}
          team={team}
          environmentId={environmentId}
          revision={revision}
          onChanged={() => setRevision((count) => count + 1)}
          onOpenIssue={(link) => openLinearIssue(panelRef, link.url)}
        />
      </PullRequestMarkdownPanelContext>
    );
  }
  if (unnamedKeys && error === null) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-4" />
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground">
      <p>{error ?? <T>This issue's Linear workspace is not connected on this device.</T>}</p>
      <Button
        size="sm"
        variant="outline"
        render={<a href={surface.url} target="_blank" rel="noreferrer" />}
      >
        <ExternalLinkIcon />
        <T>Open in Linear</T>
      </Button>
    </div>
  );
}
