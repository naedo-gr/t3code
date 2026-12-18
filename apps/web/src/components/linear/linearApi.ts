import type { LinearWorkspace } from "./linearWorkspaces";
import type { LinearIssue, LinearPullRequest, LinearState, LinearUser } from "./linearCycle.logic";

// ponytail: the installed server's Linear adapter reads no cycles, sub-issues or priority, so
// this fork-only view calls Linear from the frontend with keys kept on this device.
/** Older builds kept one key here; the page moves it into the workspace list. */
export const LINEAR_KEY_STORAGE = "t3code:linear-api-key";

export interface LinearWorkspaceInfo extends Required<LinearWorkspace> {
  /** Signed for a day: Linear's file host wants the API key, which a browser cannot send it. */
  readonly logoUrl: string | null;
}

export interface LinearCycle {
  readonly id: string;
  readonly number: number;
  readonly name: string | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly isActive: boolean;
}

export interface LinearTeam {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly states: ReadonlyArray<LinearState>;
  readonly members: ReadonlyArray<LinearUser>;
  readonly current: LinearCycle | null;
  readonly next: LinearCycle | null;
}

// Desktop strips Origin from this window's requests to other hosts, CORS preflights included
// (RemoteRequestHeaders.ts), and Linear refuses a preflight without one. A sandboxed frame's
// opaque "null" origin passes through untouched, and Linear allows it.
type RelayReply = { readonly status: number; readonly text: string } | { readonly error: string };
const replies = new Map<number, (reply: RelayReply) => void>();
let relay: Promise<Window> | undefined;
let nextId = 0;

function relayFrame(): Promise<Window> {
  relay ??= new Promise((resolve) => {
    const frame = document.createElement("iframe");
    const parentOrigin = JSON.stringify(location.origin);
    frame.hidden = true;
    frame.sandbox.add("allow-scripts");
    frame.srcdoc = `<script>addEventListener("message", async (event) => {
      if (event.source !== parent) return;
      const { id, key, body } = event.data;
      try {
        const response = await fetch("https://api.linear.app/graphql", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: key,
            "public-file-urls-expire-in": "86400",
          },
          body,
        });
        parent.postMessage({ id, status: response.status, text: await response.text() }, ${parentOrigin});
      } catch (error) {
        parent.postMessage({ id, error: String(error.message) }, ${parentOrigin});
      }
    });</script>`;
    window.addEventListener("message", (event: MessageEvent<{ id: number } & RelayReply>) => {
      if (event.source !== frame.contentWindow) return;
      replies.get(event.data.id)?.(event.data);
      replies.delete(event.data.id);
    });
    frame.addEventListener("load", () => frame.contentWindow && resolve(frame.contentWindow), {
      once: true,
    });
    document.body.append(frame);
  });
  return relay;
}

async function post(key: string, body: string) {
  const frame = await relayFrame();
  const id = nextId++;
  const reply = await new Promise<RelayReply>((resolve) => {
    replies.set(id, resolve);
    frame.postMessage({ id, key, body }, "*");
  });
  if ("error" in reply) throw new Error(reply.error);
  return reply;
}

async function request<T>(key: string, query: string, variables: object = {}): Promise<T> {
  const response = await post(key, JSON.stringify({ query, variables }));
  if (response.status === 401) throw new Error("Linear rejected the API key.");
  const body = JSON.parse(response.text) as {
    data?: T;
    errors?: ReadonlyArray<{ message: string }>;
  };
  if (body.errors?.length || !body.data) {
    throw new Error(body.errors?.[0]?.message ?? `Linear answered ${response.status}.`);
  }
  return body.data;
}

const USER = "id name displayName avatarUrl";
const STATE = "id name type color position";
const CYCLE = "id number name startsAt endsAt isActive isNext";
const ISSUE = `id identifier number title url priority createdAt
  state { ${STATE} } assignee { ${USER} } project { name color } cycle { id } parent { id }
  labels(first: 5) { nodes { id name color } }
  children(first: 50) { nodes { state { type } } }
  attachments(first: 10) { nodes { url sourceType metadata } }`;

interface RawIssue {
  readonly id: string;
  readonly identifier: string;
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly priority: number;
  readonly createdAt: string;
  readonly state: LinearState;
  readonly assignee: LinearUser | null;
  readonly project: { readonly name: string; readonly color: string } | null;
  readonly cycle: { readonly id: string } | null;
  readonly parent: { readonly id: string } | null;
  readonly labels: { readonly nodes: LinearIssue["labels"] };
  readonly children: {
    readonly nodes: ReadonlyArray<{ readonly state: { readonly type: string } }>;
  };
  readonly attachments: {
    readonly nodes: ReadonlyArray<{
      readonly url: string;
      readonly sourceType: string | null;
      readonly metadata: Record<string, unknown> | null;
    }>;
  };
}

function toIssue(raw: RawIssue): LinearIssue {
  const pullRequests = raw.attachments.nodes.flatMap((attachment): LinearPullRequest[] => {
    const meta = attachment.metadata;
    if (attachment.sourceType !== "github" || typeof meta?.number !== "number") return [];
    return [
      {
        url: attachment.url,
        number: meta.number,
        title: typeof meta.title === "string" ? meta.title : attachment.url,
        status: typeof meta.status === "string" ? meta.status : "open",
        draft: meta.draft === true,
      },
    ];
  });
  return {
    id: raw.id,
    identifier: raw.identifier,
    number: raw.number,
    title: raw.title,
    url: raw.url,
    priority: raw.priority,
    createdAt: raw.createdAt,
    state: raw.state,
    assignee: raw.assignee,
    project: raw.project,
    labels: raw.labels.nodes,
    parentId: raw.parent?.id ?? null,
    cycleId: raw.cycle?.id ?? null,
    children: {
      done: raw.children.nodes.filter((child) => child.state.type === "completed").length,
      total: raw.children.nodes.length,
    },
    pullRequests,
  };
}

export async function loadWorkspace(key: string): Promise<LinearWorkspaceInfo> {
  const data = await request<{
    organization: { id: string; name: string; urlKey: string; logoUrl: string | null };
  }>(key, `{ organization { id name urlKey logoUrl } }`);
  return { ...data.organization, key };
}

/** Teams that run cycles, or the one named by `teamKey` whether it runs them or not. */
export async function loadTeams(key: string, teamKey?: string): Promise<LinearTeam[]> {
  const data = await request<{
    teams: {
      nodes: ReadonlyArray<{
        id: string;
        key: string;
        name: string;
        cyclesEnabled: boolean;
        states: { nodes: LinearState[] };
        members: { nodes: Array<LinearUser & { active: boolean }> };
        cycles: { nodes: Array<LinearCycle & { isNext: boolean }> };
      }>;
    };
  }>(
    key,
    `query ($filter: TeamFilter) { teams(first: 10, filter: $filter) { nodes { id key name cyclesEnabled
      states(first: 30) { nodes { ${STATE} } }
      members(first: 50) { nodes { ${USER} active } }
      cycles(first: 2, filter: { or: [{ isActive: { eq: true } }, { isNext: { eq: true } }] }) { nodes { ${CYCLE} } }
    } } }`,
    teamKey === undefined ? {} : { filter: { key: { eq: teamKey } } },
  );
  return data.teams.nodes
    .filter((team) => teamKey !== undefined || team.cyclesEnabled)
    .map((team) => ({
      id: team.id,
      key: team.key,
      name: team.name,
      states: team.states.nodes,
      members: team.members.nodes.filter((member) => member.active),
      current: team.cycles.nodes.find((cycle) => cycle.isActive) ?? null,
      next: team.cycles.nodes.find((cycle) => cycle.isNext) ?? null,
    }));
}

/** The cycle's issues, and every ancestor they hang under that the cycle does not hold. */
export async function loadCycle(key: string, cycleId: string) {
  const issues: LinearIssue[] = [];
  let after: string | null = null;
  do {
    const data: {
      cycle: {
        issues: {
          nodes: RawIssue[];
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
        };
      } | null;
    } = await request(
      key,
      `query ($id: String!, $after: String) { cycle(id: $id) { issues(first: 50, after: $after) {
        nodes { ${ISSUE} } pageInfo { hasNextPage endCursor } } } }`,
      { id: cycleId, after },
    );
    if (!data.cycle) break;
    issues.push(...data.cycle.issues.nodes.map(toIssue));
    after = data.cycle.issues.pageInfo.hasNextPage ? data.cycle.issues.pageInfo.endCursor : null;
  } while (after !== null && issues.length < 500);

  const ancestors = new Map<string, LinearIssue>();
  const known = (id: string) => ancestors.has(id) || issues.some((issue) => issue.id === id);
  for (let depth = 0; depth < 5; depth++) {
    const missing = [
      ...new Set(
        [...issues, ...ancestors.values()].flatMap((issue) =>
          issue.parentId !== null && !known(issue.parentId) ? [issue.parentId] : [],
        ),
      ),
    ];
    if (missing.length === 0) break;
    const data = await request<{ issues: { nodes: RawIssue[] } }>(
      key,
      `query ($ids: [ID!]) { issues(first: 100, filter: { id: { in: $ids } }) { nodes { ${ISSUE} } } }`,
      { ids: missing },
    );
    for (const raw of data.issues.nodes) ancestors.set(raw.id, toIssue(raw));
    if (data.issues.nodes.length === 0) break;
  }
  return { issues, ancestors };
}

export interface LinearIssueUpdate {
  readonly stateId?: string;
  readonly assigneeId?: string | null;
  readonly priority?: number;
  readonly cycleId?: string | null;
}

export async function updateIssue(key: string, id: string, input: LinearIssueUpdate) {
  const data = await request<{ issueUpdate: { success: boolean } }>(
    key,
    `mutation ($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }`,
    { id, input },
  );
  if (!data.issueUpdate.success) throw new Error("Linear did not save the change.");
}

/** What a new issue can be filed under: the team's open projects, and its own and shared labels. */
export interface LinearIssueOptions {
  readonly labels: LinearIssue["labels"];
  readonly projects: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly color: string;
  }>;
}

export async function loadIssueOptions(key: string, teamId: string): Promise<LinearIssueOptions> {
  const data = await request<{
    issueLabels: { nodes: LinearIssueOptions["labels"] };
    team: { projects: { nodes: LinearIssueOptions["projects"] } };
  }>(
    key,
    `query ($team: ID!, $id: String!) {
      issueLabels(first: 100, filter: { isGroup: { eq: false }, or: [
        { team: { id: { eq: $team } } }, { team: { null: true } }
      ] }) { nodes { id name color } }
      team(id: $id) { projects(first: 50, filter: { status: { type: { nin: ["completed", "canceled"] } } }) {
        nodes { id name color } } }
    }`,
    { team: teamId, id: teamId },
  );
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return {
    labels: data.issueLabels.nodes.toSorted(byName),
    projects: data.team.projects.nodes.toSorted(byName),
  };
}

export interface LinearIssueCreate {
  readonly teamId: string;
  readonly stateId: string;
  readonly cycleId: string | null;
  readonly title: string;
  readonly description: string;
  readonly priority: number;
  readonly assigneeId: string | null;
  readonly projectId: string | null;
  readonly labelIds: ReadonlyArray<string>;
}

export async function createIssue(key: string, input: LinearIssueCreate): Promise<LinearIssue> {
  const data = await request<{ issueCreate: { success: boolean; issue: RawIssue | null } }>(
    key,
    `mutation ($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { ${ISSUE} } } }`,
    { input },
  );
  if (!data.issueCreate.success || !data.issueCreate.issue) {
    throw new Error("Linear did not create the issue.");
  }
  return toIssue(data.issueCreate.issue);
}

export interface LinearComment {
  readonly id: string;
  readonly body: string;
  readonly createdAt: string;
  readonly author: { readonly name: string; readonly avatarUrl: string | null };
}

export interface LinearIssueDetail {
  readonly issue: LinearIssue;
  readonly description: string;
  readonly cycle: {
    readonly id: string;
    readonly number: number;
    readonly name: string | null;
  } | null;
  readonly parent: Pick<LinearIssue, "id" | "identifier" | "title" | "state"> | null;
  readonly subIssues: ReadonlyArray<
    Pick<LinearIssue, "id" | "identifier" | "title" | "priority" | "state" | "assignee">
  >;
  readonly comments: ReadonlyArray<LinearComment>;
}

export async function loadIssueDetail(key: string, identifier: string): Promise<LinearIssueDetail> {
  const data = await request<{
    issue: RawIssue & {
      description: string | null;
      cycleInfo: LinearIssueDetail["cycle"];
      parentInfo: LinearIssueDetail["parent"];
      subIssues: { nodes: Array<LinearIssueDetail["subIssues"][number]> };
      comments: {
        nodes: Array<{
          id: string;
          body: string;
          createdAt: string;
          user: LinearUser | null;
          botActor: { name: string | null; avatarUrl: string | null } | null;
        }>;
      };
    };
  }>(
    key,
    `query ($id: String!) { issue(id: $id) { ${ISSUE} description
      cycleInfo: cycle { id number name }
      parentInfo: parent { id identifier title state { ${STATE} } }
      subIssues: children(first: 50) { nodes { id identifier title priority state { ${STATE} } assignee { ${USER} } } }
      comments(first: 100) { nodes { id body createdAt user { ${USER} } botActor { name avatarUrl } } }
    } }`,
    { id: identifier },
  );
  const raw = data.issue;
  return {
    issue: toIssue(raw),
    description: raw.description ?? "",
    cycle: raw.cycleInfo,
    parent: raw.parentInfo,
    subIssues: raw.subIssues.nodes,
    comments: raw.comments.nodes
      .map((comment) => ({
        id: comment.id,
        body: comment.body,
        createdAt: comment.createdAt,
        author: {
          name: comment.user?.name ?? comment.botActor?.name ?? "Linear",
          avatarUrl: comment.user?.avatarUrl ?? comment.botActor?.avatarUrl ?? null,
        },
      }))
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt)),
  };
}

export async function createComment(key: string, issueId: string, body: string) {
  const data = await request<{ commentCreate: { success: boolean } }>(
    key,
    `mutation ($input: CommentCreateInput!) { commentCreate(input: $input) { success } }`,
    { input: { issueId, body } },
  );
  if (!data.commentCreate.success) throw new Error("Linear did not save the comment.");
}

export async function loadDescription(key: string, id: string) {
  const data = await request<{ issue: { description: string | null } }>(
    key,
    `query ($id: String!) { issue(id: $id) { description } }`,
    { id },
  );
  return data.issue.description ?? "";
}
