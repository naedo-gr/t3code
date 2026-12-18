import { parseStandaloneIssueLink } from "@t3tools/client-runtime/issue-links";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CopyIcon, ExternalLinkIcon, SquarePenIcon } from "lucide-react";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

import { cn } from "~/lib/utils";

import { PullRequestMarkdown } from "../pullRequest/PullRequestMarkdown";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  createComment,
  loadIssueDetail,
  updateIssue,
  type LinearIssueDetail,
  type LinearIssueUpdate,
  type LinearTeam,
} from "./linearApi";
import { orderStates, type LinearIssue } from "./linearCycle.logic";
import {
  Avatar,
  PR_COLORS,
  PickMenu,
  PriorityIcon,
  StartThreadItems,
  StatusIcon,
  Swap,
  shortDate,
  usePriorities,
} from "./linearUi";
import { sameUrlKey } from "./linearWorkspaces";

export interface LinearIssueLink {
  readonly identifier: string;
  readonly url: string;
}

/** An issue link in this workspace, which lives under the same linear.app/<workspace> path. */
function issueLinkIn(href: string, current: string): LinearIssueLink | null {
  const [link, here] = [href, current].map((url) => parseStandaloneIssueLink(url)?.link);
  if (!link || !here || !sameUrlKey(link.workspace, here.workspace)) return null;
  return { identifier: link.key, url: href };
}

export function LinearIssuePanel({
  apiKey,
  workspaceId,
  identifier,
  team: givenTeam,
  environmentId,
  revision,
  onChanged,
  onOpenIssue,
}: {
  apiKey: string;
  workspaceId: string;
  identifier: string;
  team: LinearTeam | null;
  environmentId: EnvironmentId;
  /** Bumped when the list reloads, so the panel reloads with it. */
  revision: number;
  onChanged: () => void;
  onOpenIssue: (issue: LinearIssueLink) => void;
}) {
  const gt = useGT();
  const priorities = usePriorities();
  const [detail, setDetail] = useState<LinearIssueDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);

  const request = `${identifier}:${revision}:${reloads}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the issue from Linear's API when it or the list changes
  useEffect(() => {
    let live = true;
    loadIssueDetail(apiKey, identifier).then(
      (next) => {
        if (!live) return;
        setDetail(next);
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
  }, [apiKey, identifier, request]);

  // Each issue has its own panel instance, and Linear answers a moved issue's old ID with its new one.
  const shown = detail;
  if (shown === null) {
    return (
      <div className="flex h-full flex-col gap-4 px-5 py-14 text-sm">
        {error ? (
          <span className="text-destructive">{error}</span>
        ) : (
          // Static on purpose: a looping shimmer repaints every frame while Linear answers.
          <div aria-hidden className="flex flex-col gap-4">
            <span className="h-4 w-3/4 rounded bg-foreground/6" />
            {[40, 32, 48, 36].map((width) => (
              <span key={width} className="flex items-center gap-6">
                <span className="h-2.5 w-16 rounded bg-foreground/6" />
                <span className="h-2.5 rounded bg-foreground/6" style={{ width: `${width}%` }} />
              </span>
            ))}
            <span className="mt-2 h-2.5 w-full rounded bg-foreground/6" />
            <span className="h-2.5 w-5/6 rounded bg-foreground/6" />
          </div>
        )}
      </div>
    );
  }
  const { issue } = shown;
  // A linked issue can belong to another team, whose statuses and members differ.
  const team = issue.identifier.startsWith(`${givenTeam?.key}-`) ? givenTeam : null;

  const update = (
    input: LinearIssueUpdate,
    patch: Partial<LinearIssue>,
    cycle?: LinearIssueDetail["cycle"],
  ) => {
    setDetail({
      ...shown,
      issue: { ...issue, ...patch },
      ...(cycle === undefined ? {} : { cycle }),
    });
    updateIssue(apiKey, issue.id, input)
      .catch((cause: Error) =>
        toastManager.add({
          type: "error",
          title: gt`Could not update ${{ issue: issue.identifier }}`,
          description: cause.message,
        }),
      )
      .finally(onChanged);
  };

  const sendComment = () => {
    const body = comment.trim();
    if (!body || sending) return;
    setSending(true);
    createComment(apiKey, issue.id, body)
      .then(
        () => {
          setComment("");
          setReloads((count) => count + 1);
        },
        (cause: Error) =>
          toastManager.add({
            type: "error",
            title: gt`Could not comment on ${{ issue: issue.identifier }}`,
            description: cause.message,
          }),
      )
      .finally(() => setSending(false));
  };

  const cycles = [
    { key: "current", label: gt`Current cycle`, cycle: team?.current ?? null },
    { key: "next", label: gt`Next cycle`, cycle: team?.next ?? null },
  ].flatMap((entry) => (entry.cycle ? [{ ...entry, cycle: entry.cycle }] : []));
  const cycleName = (cycle: NonNullable<LinearIssueDetail["cycle"]>) =>
    cycle.name ?? gt`Cycle ${{ number: cycle.number }}`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b px-4">
        <span className="text-xs text-muted-foreground tabular-nums">{issue.identifier}</span>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Copy ID`}
          onClick={() => void navigator.clipboard.writeText(issue.identifier)}
        >
          <CopyIcon />
        </Button>
        {loaded !== request ? <Spinner className="size-3.5" /> : null}
        <div className="min-w-0 flex-1" />
        <Menu>
          <MenuTrigger render={<Button size="xs" variant="outline" />}>
            <SquarePenIcon />
            <T>Start thread</T>
          </MenuTrigger>
          <MenuPopup align="end">
            <StartThreadItems issue={issue} apiKey={apiKey} workspaceId={workspaceId} />
          </MenuPopup>
        </Menu>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Open in Linear`}
          render={<a href={issue.url} target="_blank" rel="noreferrer" />}
        >
          <ExternalLinkIcon />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          className="flex flex-col gap-5 px-5 py-4 motion-safe:animate-reveal"
          onClickCapture={(event: MouseEvent<HTMLDivElement>) => {
            const anchor = (event.target as Element).closest("a[href]");
            if (!anchor || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey)
              return;
            const link = issueLinkIn(anchor.getAttribute("href") ?? "", issue.url);
            if (!link) return;
            // Capture beats the markdown's own handler, which would open the browser.
            event.preventDefault();
            event.stopPropagation();
            onOpenIssue(link);
          }}
        >
          {shown.parent ? (
            <button
              type="button"
              className="flex min-w-0 items-center gap-1.5 self-start rounded text-xs text-muted-foreground hover:text-foreground"
              onClick={() =>
                onOpenIssue({
                  identifier: shown.parent!.identifier,
                  url: issue.url.replace(issue.identifier, shown.parent!.identifier),
                })
              }
            >
              <StatusIcon state={shown.parent.state} />
              <span className="tabular-nums">{shown.parent.identifier}</span>
              <span className="truncate">{shown.parent.title}</span>
            </button>
          ) : null}
          <h2 className="text-lg font-semibold text-balance">{issue.title}</h2>

          <dl className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-sm">
            <Property label={gt`Status`}>
              <PickMenu
                shape="row"
                label={gt`Status`}
                trigger={
                  <Swap value={issue.state.id} className="min-w-0 items-center gap-2">
                    <StatusIcon state={issue.state} />
                    <span className="truncate">{issue.state.name}</span>
                  </Swap>
                }
                items={orderStates(team?.states ?? [issue.state]).map((state) => ({
                  key: state.id,
                  label: state.name,
                  icon: <StatusIcon state={state} />,
                  current: state.id === issue.state.id,
                  onSelect: () => update({ stateId: state.id }, { state }),
                }))}
              />
            </Property>
            <Property label={gt`Priority`}>
              <PickMenu
                shape="row"
                label={gt`Priority`}
                trigger={
                  <Swap value={issue.priority} className="min-w-0 items-center gap-2">
                    <PriorityIcon priority={issue.priority} />
                    <span className="truncate">
                      {priorities.find((priority) => priority.value === issue.priority)?.label}
                    </span>
                  </Swap>
                }
                items={priorities.map((priority) => ({
                  key: String(priority.value),
                  label: priority.label,
                  icon: <PriorityIcon priority={priority.value} />,
                  current: priority.value === issue.priority,
                  onSelect: () =>
                    update({ priority: priority.value }, { priority: priority.value }),
                }))}
              />
            </Property>
            <Property label={gt`Assignee`}>
              <PickMenu
                shape="row"
                label={gt`Assignee`}
                trigger={
                  <Swap value={issue.assignee?.id ?? ""} className="min-w-0 items-center gap-2">
                    <Avatar user={issue.assignee} />
                    <span className="truncate">{issue.assignee?.name ?? gt`Unassigned`}</span>
                  </Swap>
                }
                items={[
                  {
                    key: "none",
                    label: gt`Unassigned`,
                    icon: <Avatar user={null} />,
                    current: issue.assignee === null,
                    onSelect: () => update({ assigneeId: null }, { assignee: null }),
                  },
                  ...(team?.members ?? []).map((member) => ({
                    key: member.id,
                    label: member.name,
                    icon: <Avatar user={member} />,
                    current: member.id === issue.assignee?.id,
                    onSelect: () => update({ assigneeId: member.id }, { assignee: member }),
                  })),
                ]}
              />
            </Property>
            <Property label={gt`Cycle`}>
              <PickMenu
                shape="row"
                label={gt`Cycle`}
                trigger={
                  <span className={cn("truncate", !shown.cycle && "text-muted-foreground")}>
                    {shown.cycle ? cycleName(shown.cycle) : gt`No cycle`}
                  </span>
                }
                items={[
                  ...cycles.map((entry) => ({
                    key: entry.key,
                    label: `${entry.label} · ${cycleName(entry.cycle)}`,
                    icon: null,
                    current: entry.cycle.id === shown.cycle?.id,
                    onSelect: () =>
                      update({ cycleId: entry.cycle.id }, { cycleId: entry.cycle.id }, entry.cycle),
                  })),
                  {
                    key: "none",
                    label: gt`No cycle`,
                    icon: null,
                    current: shown.cycle === null,
                    onSelect: () => update({ cycleId: null }, { cycleId: null }, null),
                  },
                ]}
              />
            </Property>
            {issue.project ? (
              <Property label={gt`Project`}>
                <span className="flex h-7 items-center gap-2 px-1.5">
                  <span
                    className="size-2.5 rounded-sm"
                    style={{ backgroundColor: issue.project.color }}
                  />
                  <span className="truncate">{issue.project.name}</span>
                </span>
              </Property>
            ) : null}
            {issue.labels.length > 0 ? (
              <Property label={gt`Labels`}>
                <span className="flex flex-wrap gap-1 px-1.5 py-1">
                  {issue.labels.map((label) => (
                    <span
                      key={label.id}
                      className="inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-xs"
                    >
                      <span
                        className="size-2 rounded-full"
                        style={{ backgroundColor: label.color }}
                      />
                      {label.name}
                    </span>
                  ))}
                </span>
              </Property>
            ) : null}
          </dl>

          {shown.description ? (
            <PullRequestMarkdown text={shown.description} cwd="" environmentId={environmentId} />
          ) : (
            <p className="text-sm text-muted-foreground">
              <T>No description.</T>
            </p>
          )}

          {shown.subIssues.length > 0 ? (
            <Section
              title={gt`Sub-issues`}
              detail={`${shown.subIssues.filter((sub) => sub.state.type === "completed").length}/${shown.subIssues.length}`}
            >
              {shown.subIssues.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  className="flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-accent"
                  onClick={() =>
                    onOpenIssue({
                      identifier: sub.identifier,
                      url: issue.url.replace(issue.identifier, sub.identifier),
                    })
                  }
                >
                  <PriorityIcon priority={sub.priority} />
                  <StatusIcon state={sub.state} />
                  <span className="w-16 shrink-0 text-xs text-muted-foreground tabular-nums">
                    {sub.identifier}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{sub.title}</span>
                  <Avatar user={sub.assignee} />
                </button>
              ))}
            </Section>
          ) : null}

          {issue.pullRequests.length > 0 ? (
            <Section title={gt`Pull requests`}>
              {issue.pullRequests.map((pullRequest) => (
                <a
                  key={pullRequest.url}
                  href={pullRequest.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-9 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent"
                >
                  <PullRequestGlyph.pullRequest
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0",
                      pullRequest.draft
                        ? "text-muted-foreground"
                        : (PR_COLORS[pullRequest.status] ?? ""),
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">{pullRequest.title}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    #{pullRequest.number}
                  </span>
                </a>
              ))}
            </Section>
          ) : null}

          <Section title={gt`Activity`}>
            <div className="flex flex-col gap-3">
              {shown.comments.map((entry) => (
                <article
                  key={entry.id}
                  className="rounded-lg border bg-card px-3 py-2.5 motion-safe:animate-step-in"
                >
                  <header className="mb-1.5 flex items-center gap-2 text-xs">
                    <Avatar user={{ id: entry.id, displayName: "", ...entry.author }} />
                    <span className="font-medium">{entry.author.name}</span>
                    <span className="text-muted-foreground">{shortDate(entry.createdAt)}</span>
                  </header>
                  <PullRequestMarkdown
                    text={entry.body}
                    cwd=""
                    environmentId={environmentId}
                    className="text-sm"
                  />
                </article>
              ))}
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  sendComment();
                }}
              >
                <Textarea
                  rows={3}
                  value={comment}
                  aria-label={gt`Leave a comment`}
                  placeholder={gt`Leave a comment…`}
                  onChange={(event) => setComment(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault();
                      sendComment();
                    }
                  }}
                />
                <div className="flex justify-end">
                  <Button type="submit" size="sm" disabled={!comment.trim() || sending}>
                    {sending ? <Spinner /> : null}
                    <T>Comment</T>
                  </Button>
                </div>
              </form>
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}

function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0">{children}</dd>
    </>
  );
}

function Section({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        {title}
        {detail ? <span className="tabular-nums">{detail}</span> : null}
      </h3>
      {children}
    </section>
  );
}
