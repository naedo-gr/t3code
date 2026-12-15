export type LinearStateType =
  | "triage"
  | "backlog"
  | "unstarted"
  | "started"
  | "completed"
  | "canceled";

export interface LinearState {
  readonly id: string;
  readonly name: string;
  readonly type: LinearStateType;
  readonly color: string;
  readonly position: number;
}

export interface LinearUser {
  readonly id: string;
  readonly name: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
}

export interface LinearPullRequest {
  readonly url: string;
  readonly title: string;
  readonly number: number;
  readonly status: string;
  readonly draft: boolean;
}

export interface LinearIssue {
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
  readonly labels: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly color: string;
  }>;
  readonly parentId: string | null;
  readonly cycleId: string | null;
  readonly children: { readonly done: number; readonly total: number };
  readonly pullRequests: ReadonlyArray<LinearPullRequest>;
}

export interface CycleRow {
  readonly issue: LinearIssue;
  readonly depth: number;
  /** An ancestor shown for context: it is outside this status group or this cycle. */
  readonly context: boolean;
}

export interface CycleGroup {
  readonly state: LinearState;
  readonly count: number;
  readonly rows: ReadonlyArray<CycleRow>;
}

const GROUP_ORDER: ReadonlyArray<LinearStateType> = [
  "started",
  "unstarted",
  "triage",
  "backlog",
  "completed",
  "canceled",
];

// Linear's order: urgent, high, medium, low, then no priority.
const priorityRank = (priority: number) => (priority === 0 ? 5 : priority);

const compareIssues = (a: LinearIssue, b: LinearIssue) =>
  priorityRank(a.priority) - priorityRank(b.priority) || a.number - b.number;

// Linear has types outside its documented set, such as "duplicate"; they go last.
const typeRank = (type: string) =>
  GROUP_ORDER.includes(type as LinearStateType)
    ? GROUP_ORDER.indexOf(type as LinearStateType)
    : GROUP_ORDER.length;

/** States in the order the cycle shows them: work under way first, finished work last. */
export function orderStates(states: ReadonlyArray<LinearState>): LinearState[] {
  return states.toSorted(
    (a, b) =>
      typeRank(a.type) - typeRank(b.type) ||
      // Later steps of the same kind lead, as Linear puts In Review above In Progress.
      (a.type === "started" ? b.position - a.position : a.position - b.position),
  );
}

const BOARD_ORDER: ReadonlyArray<string> = [
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
];

export interface BoardColumn {
  readonly state: LinearState;
  readonly issues: ReadonlyArray<LinearIssue>;
}

/**
 * The board's columns in workflow order, empty ones included so a card can be dropped there.
 * States outside Linear's documented types, such as "duplicate", show only while they hold issues.
 */
export function boardColumns(
  issues: ReadonlyArray<LinearIssue>,
  states: ReadonlyArray<LinearState>,
): BoardColumn[] {
  const rank = (type: string) =>
    BOARD_ORDER.includes(type) ? BOARD_ORDER.indexOf(type) : BOARD_ORDER.length;
  return states
    .toSorted((a, b) => rank(a.type) - rank(b.type) || a.position - b.position)
    .map((state) => ({
      state,
      issues: issues.filter((issue) => issue.state.id === state.id).toSorted(compareIssues),
    }))
    .filter((column) => BOARD_ORDER.includes(column.state.type) || column.issues.length > 0);
}

/**
 * One group per status the cycle's issues are in. Each issue sits under its parents, which show
 * for context when they belong to another status or to no cycle at all.
 */
export function groupCycleIssues(
  issues: ReadonlyArray<LinearIssue>,
  ancestors: ReadonlyMap<string, LinearIssue>,
  states: ReadonlyArray<LinearState>,
): CycleGroup[] {
  const byId = new Map(ancestors);
  for (const issue of issues) byId.set(issue.id, issue);
  const stateOrder = orderStates([
    ...new Map([...states, ...issues.map((issue) => issue.state)].map((s) => [s.id, s])).values(),
  ]);
  return stateOrder.flatMap((state) => {
    const members = new Set(issues.filter((issue) => issue.state.id === state.id).map((i) => i.id));
    if (members.size === 0) return [];
    const children = new Map<string | null, Set<string>>();
    for (const id of members) {
      let current = byId.get(id);
      const seen = new Set<string>();
      while (current && !seen.has(current.id)) {
        seen.add(current.id);
        const parent = current.parentId !== null ? byId.get(current.parentId) : undefined;
        const key = parent ? parent.id : null;
        const siblings = children.get(key) ?? new Set();
        siblings.add(current.id);
        children.set(key, siblings);
        current = parent;
      }
    }
    const rows: CycleRow[] = [];
    const visit = (parent: string | null, depth: number) => {
      const ids = [...(children.get(parent) ?? [])];
      for (const issue of ids.flatMap((id) => byId.get(id) ?? []).toSorted(compareIssues)) {
        rows.push({ issue, depth, context: !members.has(issue.id) });
        visit(issue.id, depth + 1);
      }
    };
    visit(null, 0);
    return [{ state, count: members.size, rows }];
  });
}
