import { parseStandaloneIssueLink } from "@t3tools/client-runtime/issue-links";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { useRightPanelStore } from "~/rightPanelStore";

export const LINEAR_WORKSPACES_STORAGE = "t3code:linear-workspaces";

const LinearWorkspace = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  key: Schema.String,
  /** The workspace's name in linear.app links. Missing on entries saved before links used it. */
  urlKey: Schema.optionalKey(Schema.String),
});
/** A Linear workspace (organization) and the personal API key that reads it. */
export type LinearWorkspace = typeof LinearWorkspace.Type;
export const LinearWorkspaces = Schema.Array(LinearWorkspace);
export const NO_WORKSPACES: readonly LinearWorkspace[] = [];

/** Refreshes a saved workspace's name and link key; one removed meanwhile stays removed. */
export function rememberWorkspace({ id, name, key, urlKey }: Required<LinearWorkspace>) {
  const saved = readLocalStorageValue(LINEAR_WORKSPACES_STORAGE, NO_WORKSPACES, LinearWorkspaces);
  const current = saved.find((workspace) => workspace.id === id);
  if (!current || (current.name === name && current.urlKey === urlKey)) return;
  writeLocalStorageValue(
    LINEAR_WORKSPACES_STORAGE,
    saved.map((workspace) => (workspace.id === id ? { id, name, key, urlKey } : workspace)),
    NO_WORKSPACES,
    LinearWorkspaces,
  );
}

export const sameUrlKey = (a: string | undefined, b: string) =>
  a?.toLowerCase() === b.toLowerCase();

/** Opens a Linear issue as a panel tab that reads it with the key saved on the Linear page. */
export function openLinearIssue(panelRef: ScopedThreadRef, url: string): boolean {
  const link = parseStandaloneIssueLink(url)?.link;
  if (!link) return false;
  const reachable = readLocalStorageValue(
    LINEAR_WORKSPACES_STORAGE,
    NO_WORKSPACES,
    LinearWorkspaces,
  ).some(({ urlKey }) => urlKey === undefined || sameUrlKey(urlKey, link.workspace));
  if (!reachable) return false;
  useRightPanelStore.getState().openIssue(panelRef, {
    projectId: "linear",
    tracker: "linear-direct",
    scope: link.workspace,
    key: link.key,
    url,
  });
  return true;
}
