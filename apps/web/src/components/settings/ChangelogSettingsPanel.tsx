import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { CLI_RELEASES_PAGE_URL, cliReleaseIndexPageUrl } from "@t3tools/shared/cliRelease";
import * as Effect from "effect/Effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { AsyncResult, Atom } from "effect/reactivity";
import { T, useGT, useLocale, Var } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";

import { APP_VERSION } from "../../branding";
import ChatMarkdown from "../ChatMarkdown";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { changelogEntries, GitHubReleases } from "./changelog.logic";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";

// ponytail: first page only (100 releases, mostly nightlies); older stable releases live on GitHub.
const changelogAtom = Atom.make(
  HttpClient.get(cliReleaseIndexPageUrl(1), {
    headers: { Accept: "application/vnd.github+json" },
  }).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(GitHubReleases)),
    Effect.map(changelogEntries),
    // Trace headers would make GitHub's CORS preflight reject the request.
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provide(FetchHttpClient.layer),
  ),
).pipe(Atom.keepAlive, Atom.withLabel("settings:changelog"));

function ReleasesLink() {
  return (
    <Button
      render={<a href={CLI_RELEASES_PAGE_URL} target="_blank" rel="noreferrer noopener" />}
      size="sm"
      variant="outline"
    >
      <T>All releases on GitHub</T>
      <ExternalLinkIcon />
    </Button>
  );
}

export function ChangelogSettingsPanel() {
  const gt = useGT();
  const locale = useLocale();
  const result = useAtomValue(changelogAtom);
  const retry = useAtomRefresh(changelogAtom);
  const entries = AsyncResult.getOrElse(result, () => null);

  if (entries === null) {
    return (
      <SettingsPageContainer>
        <SettingsSection title={gt`Changelog`} headerAction={<ReleasesLink />}>
          <div className="flex items-center justify-between gap-4 px-4 py-3 text-sm text-muted-foreground">
            {result._tag === "Failure" ? (
              <>
                <T>Could not load release notes from GitHub.</T>
                <Button size="sm" variant="outline" onClick={retry}>
                  <T>Try again</T>
                </Button>
              </>
            ) : (
              <T>Loading release notes…</T>
            )}
          </div>
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  return (
    <SettingsPageContainer>
      {entries.map((entry, index) => (
        <SettingsSection
          key={entry.version}
          id={`release-${entry.version}`}
          title={entry.version}
          titleAction={
            entry.version === APP_VERSION ? (
              <Badge variant="outline">
                <T context="badge on the release this app runs">Installed</T>
              </Badge>
            ) : null
          }
          headerAction={index === 0 ? <ReleasesLink /> : null}
          description={[
            entry.publishedAt
              ? new Date(entry.publishedAt).toLocaleDateString(locale, { dateStyle: "medium" })
              : null,
            entry.stats,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          <div className="px-4 py-3 text-sm">
            <ChatMarkdown text={entry.markdown} cwd={undefined} parseRawHtml={false} />
            <a
              className="mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
              href={entry.url}
              target="_blank"
              rel="noreferrer noopener"
            >
              {entry.hiddenItemCount > 0 ? (
                <T>
                  <Var>{entry.hiddenItemCount}</Var> more changes on GitHub
                </T>
              ) : (
                <T>View release on GitHub</T>
              )}
              <ExternalLinkIcon className="size-3" />
            </a>
          </div>
        </SettingsSection>
      ))}
    </SettingsPageContainer>
  );
}
