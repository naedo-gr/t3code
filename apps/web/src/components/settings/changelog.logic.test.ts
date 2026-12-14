import { describe, expect, it } from "vite-plus/test";

import { changelogEntries } from "./changelog.logic";

const release = (tag: string, body: string, prerelease = false) => ({
  tag_name: tag,
  html_url: `https://github.com/pingdotgg/t3code/releases/tag/${tag}`,
  body,
  draft: false,
  prerelease,
  published_at: "2026-12-12T12:02:00Z",
});

describe("changelogEntries", () => {
  it("keeps stable releases' summaries and trims PR lists", () => {
    const pullRequests = Array.from(
      { length: 14 },
      (_, index) =>
        `* fix: thing ${index} by @someone in https://github.com/pingdotgg/t3code/pull/${index}`,
    );
    const entries = changelogEntries([
      release("v0.1.17-nightly.1", "- nightly", true),
      release(
        "v0.1.16",
        "**v0.1.16** · 9 changes from 2 contributors\n\n- **Groups.** New.\n\n### Plus 7 more fixes.\n\n<details>\n* hidden",
      ),
      release("v0.1.15", ["## What's Changed", ...pullRequests].join("\n")),
    ]);

    expect(entries.map((entry) => entry.version)).toEqual(["0.1.16", "0.1.15"]);
    expect(entries[0]).toMatchObject({
      stats: "9 changes from 2 contributors",
      markdown: "- **Groups.** New.\n\nPlus 7 more fixes.",
      hiddenItemCount: 0,
    });
    expect(entries[1]!.markdown.split("\n")).toHaveLength(12);
    expect(entries[1]!.markdown).toMatch(/^\* fix: thing 0 \(#0\)$/m);
    expect(entries[1]!.hiddenItemCount).toBe(2);
  });
});
