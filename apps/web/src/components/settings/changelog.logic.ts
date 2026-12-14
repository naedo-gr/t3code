import * as Schema from "effect/Schema";

const GitHubRelease = Schema.Struct({
  tag_name: Schema.String,
  html_url: Schema.String,
  body: Schema.NullOr(Schema.String),
  draft: Schema.Boolean,
  prerelease: Schema.Boolean,
  published_at: Schema.NullOr(Schema.String),
});
export const GitHubReleases = Schema.Array(GitHubRelease);

export interface ChangelogEntry {
  readonly version: string;
  readonly url: string;
  readonly publishedAt: string | null;
  readonly stats: string | null;
  readonly markdown: string;
  readonly hiddenItemCount: number;
}

const MAX_ITEMS = 12;

/** Stable releases, newest first, keeping the curated summary above GitHub's full changelog. */
export function changelogEntries(
  releases: ReadonlyArray<typeof GitHubRelease.Type>,
): ChangelogEntry[] {
  return releases
    .filter((release) => !release.draft && !release.prerelease)
    .map((release) => {
      let stats: string | null = null;
      let items = 0;
      const lines: string[] = [];
      for (const raw of (release.body ?? "").split("<details>")[0]!.split("\n")) {
        const line = raw.trimEnd();
        const statsLine = /^\*\*v\S+\*\* · (.+)$/.exec(line);
        if (statsLine) {
          stats = statsLine[1]!;
          continue;
        }
        if (/^#+ What's Changed$/i.test(line) || /^\*\*Full Changelog\*\*/.test(line)) continue;
        if (/^[*-] /.test(line) && ++items > MAX_ITEMS) continue;
        lines.push(
          line
            .replace(/^#+\s+/, "")
            .replace(/ by @\S+ in https:\/\/github\.com\/\S+\/pull\/(\d+)$/, " (#$1)"),
        );
      }
      return {
        version: release.tag_name.replace(/^v/, ""),
        url: release.html_url,
        publishedAt: release.published_at,
        stats,
        markdown: lines.join("\n").trim(),
        hiddenItemCount: Math.max(0, items - MAX_ITEMS),
      };
    });
}
