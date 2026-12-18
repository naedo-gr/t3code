import type { PullRequestAction } from "@t3tools/contracts";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { T, useMessages, Var } from "gt-react";
import { EyeIcon, SearchIcon, type LucideIcon } from "lucide-react";
import { PullRequestChangeBreakdownStat } from "./PullRequestChangeBreakdownStat";
import { PullRequestStackPopover } from "./PullRequestStackPopover";
import {
  PullRequestSpeedActions,
  type PullRequestSpeedActionResult,
} from "./PullRequestSpeedActions";
import { Fragment, memo, type ReactNode, type RefCallback } from "react";

import type { MessageResolver } from "~/i18n/messages";
import { RelativeTime } from "~/components/RelativeTime";
import { cn } from "~/lib/utils";
import { getSourceControlPresentationForKind } from "~/sourceControlPresentation";
import { useProject } from "~/state/entities";
import { textDirection } from "~/textDirection";

import { PullRequestChecksPopover } from "./PullRequestChecksPopover";
import { pullRequestPanelReference } from "./usePullRequestDetail";
import type { EnvironmentPullRequestEntry } from "./pullRequestList.logic";
import { openOnHostLabel, showPullRequestLinkContextMenu } from "./pullRequestLinkContextMenu";
import {
  PULL_REQUEST_PAGE_ROW_CLASS,
  PULL_REQUEST_ROW_CLASS,
  PULL_REQUEST_ROW_NUMBER_CLASS,
  PullRequestRowAuthor,
  PullRequestRowGlyph,
} from "./PullRequestListRow";
import { PullRequestPrivateMark } from "./PullRequestDetailLayout";
import {
  PullRequestLabelChip,
  resolvePullRequestConflict,
  resolvePullRequestState,
  reviewDecisionPresentation,
} from "./pullRequestPresentation";
import type { PullRequestGlyphIcon } from "./pullRequestIcons";
import { ProjectFavicon } from "../ProjectFavicon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const LABEL_SLOTS = [
  { overflow: "@xl/pr-row-meta:hidden" },
  { overflow: "@3xl/pr-row-meta:hidden" },
  { overflow: "" },
] as const;

function PullRequestRowLabels({ labels }: { labels: EnvironmentPullRequestEntry["labels"] }) {
  if (labels.length === 0) return null;
  return (
    <span className="flex min-w-0 items-center gap-1">
      {LABEL_SLOTS.map((slot, index) => {
        const label = labels[index];
        if (!label) return null;
        const remaining = labels.length - index - 1;
        return (
          <PullRequestLabelChip
            key={label.name}
            label={label}
            className={
              index === 0
                ? ""
                : index === 1
                  ? "hidden @xl/pr-row-meta:inline-flex"
                  : "hidden @3xl/pr-row-meta:inline-flex"
            }
          >
            {remaining > 0 ? (
              <span className={cn("shrink-0", slot.overflow)}>+{remaining}</span>
            ) : null}
          </PullRequestLabelChip>
        );
      })}
    </span>
  );
}

function PullRequestRowStatusIcon({
  Icon,
  toneClassName,
  label,
}: {
  Icon: LucideIcon | PullRequestGlyphIcon;
  toneClassName?: string;
  label: ReactNode;
}) {
  return (
    <SharedTooltipTrigger render={<span className="inline-flex shrink-0" />} label={label}>
      <Icon aria-hidden className={cn("size-3", toneClassName)} />
      <span className="sr-only">{label}</span>
    </SharedTooltipTrigger>
  );
}

/**
 * What an open pull request waits on, as an icon with its words in the tooltip: failing checks
 * first, then conflicts, requested changes, a draft, your review, running checks, a missing review,
 * and last ready or passing. Null when there is nothing to say.
 */
function pullRequestRowStatus(entry: EnvironmentPullRequestEntry, resolve: MessageResolver) {
  if (entry.state !== "open") return null;
  const checks = (label: ReactNode) =>
    entry.checksState === undefined ? null : (
      <SharedTooltipTrigger render={<span className="inline-flex shrink-0" />} label={label}>
        <PullRequestChecksPopover
          checksState={entry.checksState}
          environmentId={entry.environmentId}
          reference={{
            ...pullRequestPanelReference({ ...entry, host: entry.host.toLowerCase() }),
            allowStale: false,
          }}
          label={<span className="sr-only">{label}</span>}
        />
      </SharedTooltipTrigger>
    );
  if (entry.checksState === "failing") return checks(<T>Checks failing</T>);
  // A draft's conflict outranks the draft here; the shared resolver hides it for other callers.
  const conflict = resolvePullRequestConflict({ ...entry, isDraft: false }, resolve);
  if (conflict) {
    return (
      <PullRequestRowStatusIcon
        Icon={conflict.Icon}
        toneClassName={conflict.toneClassName}
        label={conflict.label}
      />
    );
  }
  const review =
    entry.reviewDecision === undefined ? null : reviewDecisionPresentation(entry.reviewDecision);
  if (review && entry.reviewDecision === "changes-requested") {
    return (
      <PullRequestRowStatusIcon
        Icon={review.Icon}
        toneClassName={review.toneClassName}
        label={resolve(review.label)}
      />
    );
  }
  if (entry.isDraft) {
    const draft = resolvePullRequestState(entry, resolve);
    return (
      <PullRequestRowStatusIcon
        Icon={draft.Icon}
        toneClassName={draft.toneClassName}
        label={draft.label}
      />
    );
  }
  if (entry.viewerReviewRequested) {
    return <PullRequestRowStatusIcon Icon={EyeIcon} label={<T>Your review</T>} />;
  }
  if (entry.checksState === "pending") return checks(<T>Checks running</T>);
  if (review && entry.reviewDecision === "review-required") {
    return (
      <PullRequestRowStatusIcon
        Icon={review.Icon}
        toneClassName={review.toneClassName}
        label={<T>Review required</T>}
      />
    );
  }
  if (review && entry.reviewDecision === "approved") {
    return (
      checks(<T>Ready to merge</T>) ?? (
        <PullRequestRowStatusIcon
          Icon={review.Icon}
          toneClassName={review.toneClassName}
          label={resolve(review.label)}
        />
      )
    );
  }
  return checks(<T>Checks passing</T>);
}

function PullRequestRowRepository({ entry }: { entry: EnvironmentPullRequestEntry }) {
  const project = useProject(scopeProjectRef(entry.environmentId, entry.projectId));
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      {project ? <ProjectFavicon project={project} className="size-3.5" defer /> : null}
      <span className="truncate">{entry.repository}</span>
    </span>
  );
}

export type PullRequestRowTarget = Pick<
  EnvironmentPullRequestEntry,
  "environmentId" | "projectId" | "host" | "repository" | "number"
>;

function PullRequestRowImpl({
  entry,
  selected,
  showProjectTitle,
  showProvider,
  environmentLabel,
  matchedElsewhere,
  statsKey,
  statsRef,
  onSelect,
  onIntent,
  hostActions,
  onActed,
  closing = false,
  sweeping = false,
  onCloseSweepStart,
}: {
  entry: EnvironmentPullRequestEntry;
  selected: boolean;
  showProjectTitle: boolean;
  showProvider: boolean;
  environmentLabel?: string;
  matchedElsewhere?: boolean;
  /** Visibility key for deferred line-count reads. */
  statsKey?: string;
  statsRef?: RefCallback<HTMLDivElement>;
  onSelect: (entry: PullRequestRowTarget) => void;
  /** The row the pointer or focus rests on, or null when it leaves. */
  onIntent?: (entry: PullRequestRowTarget | null) => void;
  hostActions: ReadonlySet<PullRequestAction>;
  onActed: (result: PullRequestSpeedActionResult) => void;
  closing?: boolean;
  sweeping?: boolean;
  onCloseSweepStart?: (entry: EnvironmentPullRequestEntry, event: PointerEvent) => void;
}) {
  const { Icon, providerName, terminology } = getSourceControlPresentationForKind(entry.provider);
  const resolve = useMessages();
  const reference = {
    projectId: entry.projectId,
    host: entry.host,
    repository: entry.repository,
    number: entry.number,
  };
  const login = entry.author?.login ?? "ghost";
  const status = pullRequestRowStatus(entry, resolve);
  const meta = [
    {
      key: "number",
      node: (
        <span
          className={PULL_REQUEST_ROW_NUMBER_CLASS}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void showPullRequestLinkContextMenu({
              url: entry.url,
              openLabel: openOnHostLabel(sourceControlClients.get(entry.provider)),
              position: { x: event.clientX, y: event.clientY },
              source: contextMenuSourceOf(event),
            });
          }}
        >
          #{entry.number}
        </span>
      ),
    },
    showProvider && {
      key: "provider",
      node: (
        <SharedTooltipTrigger
          render={<span className="inline-flex shrink-0" />}
          label={providerName}
        >
          <Icon aria-label={providerName} className="size-3" />
        </SharedTooltipTrigger>
      ),
    },
    {
      key: "author",
      node: (
        <span className="min-w-0 truncate">
          {entry.updatedAt ? (
            <T>
              <Var>{login}</Var> updated <Var>{<RelativeTime timestamp={entry.updatedAt} />}</Var>
            </T>
          ) : (
            login
          )}
        </span>
      ),
    },
    showProjectTitle && {
      key: "repository",
      node: <PullRequestRowRepository entry={entry} />,
    },
    environmentLabel && {
      key: "environment",
      node: <span className="min-w-0 max-w-32 truncate">{environmentLabel}</span>,
    },
    entry.stack && {
      key: "stack",
      node: (
        <PullRequestStackPopover
          environmentId={entry.environmentId}
          reference={reference}
          membership={entry.stack}
          onSelect={(target) =>
            onSelect({ ...target, host: entry.host, environmentId: entry.environmentId })
          }
        />
      ),
    },
    status && { key: "status", node: status },
    matchedElsewhere && {
      key: "matched",
      node: (
        <SharedTooltipTrigger
          render={<span className="flex min-w-0 items-center gap-1" />}
          label={<T>Matched in the description</T>}
        >
          <SearchIcon aria-hidden className="size-3 shrink-0" />
          <span className="truncate">
            <T>matched in the description</T>
          </span>
        </SharedTooltipTrigger>
      ),
    },
  ].filter((item) => !!item);
  return (
    <div
      ref={statsRef}
      data-pull-request-stats-key={statsKey}
      data-pull-request-key={statsKey}
      className={cn(
        "flex items-center rounded-md [content-visibility:auto] [contain-intrinsic-block-size:56.5px]",
        selected
          ? "bg-accent forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
          : "hover:bg-accent/60",
      )}
    >
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect(entry)}
        onPointerEnter={() => onIntent?.(entry)}
        onPointerLeave={(event) => {
          if (event.currentTarget !== document.activeElement) onIntent?.(null);
        }}
        onFocus={() => onIntent?.(entry)}
        onBlur={(event) => {
          if (!event.currentTarget.matches(":hover")) onIntent?.(null);
        }}
        className={cn(PULL_REQUEST_ROW_CLASS, PULL_REQUEST_PAGE_ROW_CLASS)}
      >
        <PullRequestRowGlyph
          state={entry.state}
          isDraft={entry.isDraft}
          mergeability={entry.mergeability}
          baseBranch={entry.baseBranch}
          className="mt-0.75 self-start"
        />
        <span className="@container/pr-row-meta min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
            <span
              className="min-w-0 line-clamp-2 text-sm font-medium wrap-anywhere"
              dir={textDirection(entry.title)}
            >
              {entry.title}
            </span>
            {entry.visibility === "private" ? (
              <PullRequestPrivateMark className="size-3 shrink-0 text-muted-foreground" />
            ) : null}
            {entry.labels.length > 0 ? <PullRequestRowLabels labels={entry.labels} /> : null}
          </span>
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-muted-foreground">
            {meta.map((item, index) => (
              <Fragment key={item.key}>
                {index > 0 ? <span aria-hidden>·</span> : null}
                {item.node}
              </Fragment>
            ))}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-3 self-center pl-2 text-2xs">
          <PullRequestChangeBreakdownStat
            environmentId={entry.environmentId}
            reference={reference}
            additions={entry.additions}
            deletions={entry.deletions}
            className="font-mono"
          />
          <PullRequestRowAuthor
            actor={entry.author}
            avatarClassName="size-5"
            labelClassName="sr-only"
          />
        </span>
      </button>
      {hostActions.size > 0 ? (
        <PullRequestSpeedActions
          entry={entry}
          hostActions={hostActions}
          terminology={terminology}
          onActed={onActed}
          closing={closing}
          sweeping={sweeping}
          {...(onCloseSweepStart ? { onCloseSweepStart } : {})}
        />
      ) : null}
    </div>
  );
}

export const PullRequestRow = memo(PullRequestRowImpl);
