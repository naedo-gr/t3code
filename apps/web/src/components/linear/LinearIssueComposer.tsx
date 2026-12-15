import { T, useGT } from "gt-react";
import { BoxIcon, RepeatIcon, TagIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "../ui/button";
import { Dialog, DialogPopup } from "../ui/dialog";
import { Input } from "../ui/input";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  createIssue,
  loadIssueOptions,
  type LinearIssueOptions,
  type LinearTeam,
} from "./linearApi";
import { orderStates, type LinearIssue } from "./linearCycle.logic";
import { Avatar, PickMenu, PriorityIcon, StatusIcon, Swap, usePriorities } from "./linearUi";

const EMPTY_DRAFT = {
  title: "",
  description: "",
  priority: 0,
  assigneeId: null as string | null,
  projectId: null as string | null,
  labelIds: [] as ReadonlyArray<string>,
};
const CHIP_CONTENT = "flex max-w-40 items-center gap-1.5 px-0.5 text-xs";

/** Stays mounted while closed, so a draft dismissed by accident is still there on reopening. */
export function LinearIssueComposer({
  open,
  stateId,
  cycleId,
  team,
  apiKey,
  onOpenChange,
  onStateChange,
  onCycleChange,
  onCreated,
}: {
  open: boolean;
  stateId: string;
  cycleId: string | null;
  team: LinearTeam;
  apiKey: string;
  onOpenChange: (open: boolean) => void;
  onStateChange: (stateId: string) => void;
  onCycleChange: (cycleId: string | null) => void;
  onCreated: (issue: LinearIssue) => void;
}) {
  const gt = useGT();
  const priorities = usePriorities();
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [creating, setCreating] = useState(false);
  const [options, setOptions] = useState<LinearIssueOptions | null>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const edit = (patch: Partial<typeof EMPTY_DRAFT>) =>
    setDraft((current) => ({ ...current, ...patch }));

  const teamId = team.id;
  const needsOptions = open && options === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the team's labels and projects from Linear's API the first time the composer opens
  useEffect(() => {
    if (!needsOptions) return;
    let live = true;
    loadIssueOptions(apiKey, teamId).then(
      (next) => live && setOptions(next),
      (cause: Error) =>
        live &&
        toastManager.add({
          type: "error",
          title: gt`Could not load labels and projects`,
          description: cause.message,
        }),
    );
    return () => {
      live = false;
    };
  }, [needsOptions, apiKey, teamId, gt]);

  const title = draft.title.trim();
  const submit = () => {
    if (!title || creating) return;
    setCreating(true);
    createIssue(apiKey, {
      teamId,
      stateId,
      cycleId,
      title,
      description: draft.description.trim(),
      priority: draft.priority,
      assigneeId: draft.assigneeId,
      projectId: draft.projectId,
      labelIds: draft.labelIds,
    })
      .then(
        (issue) => {
          setDraft(EMPTY_DRAFT);
          onOpenChange(false);
          onCreated(issue);
        },
        (cause: Error) =>
          toastManager.add({
            type: "error",
            title: gt`Could not create the issue`,
            description: cause.message,
          }),
      )
      .finally(() => setCreating(false));
  };
  const submitOnShortcut = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    submit();
  };

  const state = team.states.find((candidate) => candidate.id === stateId);
  const assignee = team.members.find((member) => member.id === draft.assigneeId) ?? null;
  const project = options?.projects.find((candidate) => candidate.id === draft.projectId) ?? null;
  const labels = options?.labels.filter((label) => draft.labelIds.includes(label.id)) ?? [];
  const priority = priorities.find((candidate) => candidate.value === draft.priority);
  const cycles = [team.current, team.next].flatMap((cycle) =>
    cycle ? [{ id: cycle.id, name: cycle.name ?? gt`Cycle ${{ number: cycle.number }}` }] : [],
  );
  const cycle = cycles.find((candidate) => candidate.id === cycleId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-2xl" aria-label={gt`New issue`}>
        <form
          className="flex min-h-0 flex-col gap-1 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          onKeyDown={submitOnShortcut}
        >
          <div className="flex h-6 items-center gap-2 px-3">
            <span className="flex h-5 items-center rounded bg-foreground/8 px-1.5 text-xs font-medium text-muted-foreground">
              {team.key}
            </span>
            <span className="text-sm font-medium">
              <T>New issue</T>
            </span>
          </div>
          <div className="mt-2 text-lg font-semibold">
            <Input
              unstyled
              className="block"
              placeholder={gt`Issue title`}
              aria-label={gt`Issue title`}
              value={draft.title}
              onChange={(event) => edit({ title: event.target.value })}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.metaKey || event.ctrlKey) return;
                if (event.nativeEvent.isComposing) return;
                event.preventDefault();
                descriptionRef.current?.focus();
              }}
            />
          </div>
          <div className="text-sm [&_textarea]:resize-none">
            <Textarea
              ref={descriptionRef}
              unstyled
              rows={4}
              className="block"
              placeholder={gt`Add description…`}
              aria-label={gt`Description`}
              value={draft.description}
              onChange={(event) => edit({ description: event.target.value })}
            />
          </div>
          <div className="flex items-end gap-3 px-3 pt-3 pb-1">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <PickMenu
                label={gt`Status`}
                shape="chip"
                trigger={
                  <Swap value={stateId}>
                    <span className={CHIP_CONTENT}>
                      {state ? <StatusIcon state={state} /> : null}
                      <span className="truncate">{state?.name}</span>
                    </span>
                  </Swap>
                }
                items={orderStates(team.states).map((candidate) => ({
                  key: candidate.id,
                  label: candidate.name,
                  icon: <StatusIcon state={candidate} />,
                  current: candidate.id === stateId,
                  onSelect: () => onStateChange(candidate.id),
                }))}
              />
              <PickMenu
                label={gt`Priority`}
                shape="chip"
                trigger={
                  <Swap value={draft.priority}>
                    <span className={CHIP_CONTENT}>
                      <PriorityIcon priority={draft.priority} />
                      {draft.priority === 0 ? <T>Priority</T> : priority?.label}
                    </span>
                  </Swap>
                }
                items={priorities.map((candidate) => ({
                  key: String(candidate.value),
                  label: candidate.label,
                  icon: <PriorityIcon priority={candidate.value} />,
                  current: candidate.value === draft.priority,
                  onSelect: () => edit({ priority: candidate.value }),
                }))}
              />
              <PickMenu
                label={gt`Assignee`}
                shape="chip"
                trigger={
                  <Swap value={draft.assigneeId ?? ""}>
                    <span className={CHIP_CONTENT}>
                      <Avatar user={assignee} />
                      <span className="truncate">{assignee?.name ?? <T>Assignee</T>}</span>
                    </span>
                  </Swap>
                }
                items={[
                  {
                    key: "none",
                    label: gt`Unassigned`,
                    icon: <Avatar user={null} />,
                    current: assignee === null,
                    onSelect: () => edit({ assigneeId: null }),
                  },
                  ...team.members.map((member) => ({
                    key: member.id,
                    label: member.name,
                    icon: <Avatar user={member} />,
                    current: member.id === draft.assigneeId,
                    onSelect: () => edit({ assigneeId: member.id }),
                  })),
                ]}
              />
              <PickMenu
                label={gt`Project`}
                shape="chip"
                trigger={
                  <Swap value={draft.projectId ?? ""}>
                    <span className={CHIP_CONTENT}>
                      <BoxIcon
                        className="size-4 shrink-0 text-muted-foreground"
                        style={project ? { color: project.color } : undefined}
                      />
                      <span className="truncate">{project?.name ?? <T>Project</T>}</span>
                    </span>
                  </Swap>
                }
                items={[
                  {
                    key: "none",
                    label: gt`No project`,
                    icon: <BoxIcon />,
                    current: project === null,
                    onSelect: () => edit({ projectId: null }),
                  },
                  ...(options?.projects ?? []).map((candidate) => ({
                    key: candidate.id,
                    label: candidate.name,
                    icon: <BoxIcon style={{ color: candidate.color }} />,
                    current: candidate.id === draft.projectId,
                    onSelect: () => edit({ projectId: candidate.id }),
                  })),
                ]}
              />
              <Menu>
                <MenuTrigger
                  aria-label={gt`Labels`}
                  render={
                    <button
                      type="button"
                      className="flex h-6 shrink-0 cursor-pointer items-center rounded-full border px-1.5 transition-colors duration-150 hover:bg-foreground/8 hover:duration-0"
                    />
                  }
                >
                  <span className={CHIP_CONTENT}>
                    {labels.length === 0 ? (
                      <TagIcon className="size-4 shrink-0 text-muted-foreground" />
                    ) : (
                      labels.map((label) => (
                        <span
                          key={label.id}
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: label.color }}
                        />
                      ))
                    )}
                    <span className="truncate">
                      {labels.length === 0 ? (
                        <T>Labels</T>
                      ) : (
                        labels.map((label) => label.name).join(", ")
                      )}
                    </span>
                  </span>
                </MenuTrigger>
                <MenuPopup>
                  {options?.labels.map((label) => (
                    <MenuCheckboxItem
                      key={label.id}
                      checked={draft.labelIds.includes(label.id)}
                      onCheckedChange={(checked) =>
                        edit({
                          labelIds: checked
                            ? [...draft.labelIds, label.id]
                            : draft.labelIds.filter((id) => id !== label.id),
                        })
                      }
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className="size-2 rounded-full"
                          style={{ backgroundColor: label.color }}
                        />
                        {label.name}
                      </span>
                    </MenuCheckboxItem>
                  ))}
                  {options === null || options.labels.length === 0 ? (
                    <MenuItem disabled>
                      {options === null ? <T>Loading labels…</T> : <T>No labels yet</T>}
                    </MenuItem>
                  ) : null}
                </MenuPopup>
              </Menu>
              <PickMenu
                label={gt`Cycle`}
                shape="chip"
                trigger={
                  <Swap value={cycleId ?? ""}>
                    <span className={CHIP_CONTENT}>
                      <RepeatIcon className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{cycle?.name ?? <T>No cycle</T>}</span>
                    </span>
                  </Swap>
                }
                items={[
                  {
                    key: "none",
                    label: gt`No cycle`,
                    icon: <RepeatIcon />,
                    current: cycleId === null,
                    onSelect: () => onCycleChange(null),
                  },
                  ...cycles.map((candidate) => ({
                    key: candidate.id,
                    label: candidate.name,
                    icon: <RepeatIcon />,
                    current: candidate.id === cycleId,
                    onSelect: () => onCycleChange(candidate.id),
                  })),
                ]}
              />
            </div>
            <Button type="submit" size="sm" disabled={!title || creating}>
              {creating ? <Spinner /> : null}
              <T>Create issue</T>
            </Button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
