import { describe, expect, it } from "vite-plus/test";

import { groupCycleIssues, type LinearIssue, type LinearState } from "./linearCycle.logic";

const state = (id: string, type: LinearState["type"], position: number): LinearState => ({
  id,
  name: id,
  type,
  color: "#000",
  position,
});
const review = state("In Review", "started", 1002);
const progress = state("In Progress", "started", 2);
const done = state("Done", "completed", 3);

const issue = (number: number, s: LinearState, parentId: string | null = null, priority = 0) =>
  ({
    id: `GC-${number}`,
    identifier: `GC-${number}`,
    number,
    title: "",
    url: "",
    priority,
    createdAt: "",
    state: s,
    assignee: null,
    project: null,
    labels: [],
    parentId,
    cycleId: "c",
    children: { done: 0, total: 0 },
    pullRequests: [],
  }) satisfies LinearIssue;

describe("groupCycleIssues", () => {
  it("nests issues under their parents, showing ancestors from other groups for context", () => {
    const root = issue(62, done);
    const parent = issue(104, progress, "GC-62");
    const issues = [
      issue(319, review, "GC-104"),
      issue(318, review, "GC-104"),
      parent,
      issue(7, progress, null, 2),
    ];
    const groups = groupCycleIssues(issues, new Map([[root.id, root]]), [progress, review, done]);

    expect(
      groups.map((group) => [
        group.state.id,
        group.count,
        group.rows.map(
          (row) => `${"  ".repeat(row.depth)}${row.issue.id}${row.context ? "*" : ""}`,
        ),
      ]),
    ).toEqual([
      ["In Review", 2, ["GC-62*", "  GC-104*", "    GC-318", "    GC-319"]],
      ["In Progress", 2, ["GC-7", "GC-62*", "  GC-104"]],
    ]);
  });
});
