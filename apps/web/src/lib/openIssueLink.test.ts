import { EnvironmentId, ProjectId, SourceControlProviderKind, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({ openIssue: vi.fn() }));
const environmentId = EnvironmentId.make("env");

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../components/issue/issueListPreferences", () => ({
  readIssueListPreferences: () => ({}),
}));
vi.mock("../rightPanelStore", () => ({
  ISSUES_PANEL_REF: { environmentId: "issues", threadId: "issues" },
  PULL_REQUESTS_PANEL_REF: { environmentId: "pulls", threadId: "pulls" },
  useRightPanelStore: { getState: () => ({ openIssue: state.openIssue }) },
}));
vi.mock("../state/entities", () => ({
  useProjects: () => [
    {
      id: ProjectId.make("project"),
      environmentId,
      repositoryIdentity: {
        canonicalKey: "github.com/owner/repo",
        provider: SourceControlProviderKind.make("github"),
        displayName: "owner/repo",
        owner: "owner",
        name: "repo",
      },
    },
  ],
  useServerConfigs: () =>
    new Map([[environmentId, { environment: { capabilities: { issues: true } } }]]),
}));

const { useOpenIssueLink } = await import("./openIssueLink");
const { writeLocalStorageValue } = await import("../hooks/useLocalStorage");
const { LINEAR_WORKSPACES_STORAGE, LinearWorkspaces, NO_WORKSPACES } =
  await import("../components/linear/linearWorkspaces");

const url = "https://github.com/owner/repo/issues/1";
const threadRef = { environmentId, threadId: ThreadId.make("thread") };

function setup() {
  state.openIssue.mockReset();
}

function click(modifiers: { altKey?: boolean; shiftKey?: boolean } = {}) {
  return {
    metaKey: false,
    ctrlKey: false,
    ...modifiers,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  };
}

describe("useOpenIssueLink", () => {
  it("opens a plain click on a bound repository's issue beside the thread", () => {
    setup();
    const event = click();
    expect(useOpenIssueLink(threadRef)(event, url)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(state.openIssue).toHaveBeenCalledWith(
      threadRef,
      expect.objectContaining({ tracker: "github", scope: "owner/repo", key: "1" }),
    );
  });

  it("opens a Linear issue with a key saved on this device, and no other workspace's", () => {
    setup();
    const save = (urlKey?: string) =>
      writeLocalStorageValue(
        LINEAR_WORKSPACES_STORAGE,
        [{ id: "org", name: "Acme", key: "key", ...(urlKey ? { urlKey } : {}) }],
        NO_WORKSPACES,
        LinearWorkspaces,
      );
    const open = () =>
      useOpenIssueLink(threadRef)(click(), "https://linear.app/acme/issue/DEV-188/offline-sync");
    expect(open()).toBe(false);
    save("elsewhere");
    expect(open()).toBe(false);
    for (const urlKey of ["acme", undefined]) {
      save(urlKey);
      expect(open()).toBe(true);
    }
    expect(state.openIssue).toHaveBeenLastCalledWith(
      threadRef,
      expect.objectContaining({ tracker: "linear-direct", scope: "acme", key: "DEV-188" }),
    );
  });
});
