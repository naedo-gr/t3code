import type { DeviceHostSummary, DevicePlatform } from "@t3tools/contracts";
import {
  Camera,
  ChevronLeft,
  Home,
  Keyboard,
  Box,
  GripHorizontal,
  GripVertical,
  MoreHorizontal,
  PictureInPicture2,
  Power,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Square,
  Type,
  X,
  MoonIcon,
  SunIcon,
} from "lucide-react";
import { T, useGT, useMessages, msg } from "gt-react";
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
} from "~/components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { preloadThreadPreviewMiniPlayer } from "../preview/ThreadPreviewMiniPlayerHost";
import type { DeviceStreamHandle, DeviceViewControls } from "./DeviceStreamView";
import { useDeviceRailPosition, type DeviceRailPosition } from "./deviceFrameLayout";
import type { DeviceControls } from "./useDeviceControls";

export function DeviceControlsRail(props: {
  platform: DevicePlatform;
  hostKind: DeviceHostSummary["kind"] | undefined;
  handle: DeviceStreamHandle | null;
  view: DeviceViewControls;
  controls: DeviceControls;
  screenshotPending: boolean;
  onScreenshot: () => void;
  toolsOpen: boolean;
  onTools: () => void;
  onFloat: () => void;
  onClose: () => void;
  onPowerOff: () => void;
}) {
  const { view, handle, controls } = props;
  const [position, setPosition] = useDeviceRailPosition();
  const popupSide = POPUP_SIDE[position];
  const vertical = position === "right";
  const railRef = useRef<HTMLElement>(null);
  const dragPointer = useRef<number | null>(null);
  const snapToPointer = (event: PointerEvent) => {
    const stage = railRef.current?.parentElement?.getBoundingClientRect();
    if (!stage) return;
    const distances: ReadonlyArray<readonly [DeviceRailPosition, number]> = [
      ["right", stage.right - event.clientX],
      ["top", event.clientY - stage.top],
      ["bottom", stage.bottom - event.clientY],
    ];
    const [nearest] = distances.reduce((best, next) => (next[1] < best[1] ? next : best));
    if (nearest !== position) setPosition(nearest);
  };
  const moveWithKeys = (event: KeyboardEvent) => {
    const next = ARROW_POSITIONS[event.key];
    if (!next) return;
    event.preventDefault();
    setPosition(next);
  };
  const settings = controls.detail?.settings;
  const inputDisabled = !handle?.inputConnected;
  const runsHostCommands = props.hostKind === "local" || props.hostKind === "ssh";
  const nextAppearance = settings?.appearance === "dark" ? "light" : "dark";
  const gt = useGT();
  const m = useMessages();
  return (
    <aside
      aria-label={gt`Device controls`}
      ref={railRef}
      data-layout="rail"
      data-orientation={vertical ? "vertical" : "horizontal"}
      className={cn(
        "group/rail pointer-events-none absolute z-10 flex items-center gap-2 [justify-content:safe_center] [scrollbar-width:none]",
        {
          right: "inset-y-0 right-0 w-14 flex-col overflow-y-auto py-3 pr-2",
          top: "inset-x-0 top-0 h-14 flex-row overflow-x-auto px-3 pt-2",
          bottom: "inset-x-0 bottom-0 h-14 flex-row overflow-x-auto px-3 pb-2",
        }[position],
      )}
    >
      <div
        className={cn(
          "pointer-events-auto flex shrink-0 items-center gap-1 rounded-full border border-border/50 bg-background/80 p-2 shadow-sm [scrollbar-width:none]",
          vertical ? "flex-col overflow-y-auto" : "flex-row overflow-x-auto",
        )}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={gt`Move device controls`}
                className="flex h-5 w-7 cursor-grab touch-none items-center group-data-[orientation=horizontal]/rail:h-7 group-data-[orientation=horizontal]/rail:w-5 justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  dragPointer.current = event.pointerId;
                }}
                onPointerMove={(event) => {
                  if (dragPointer.current === event.pointerId) snapToPointer(event);
                }}
                onPointerUp={() => (dragPointer.current = null)}
                onLostPointerCapture={() => (dragPointer.current = null)}
                onKeyDown={moveWithKeys}
              />
            }
          >
            {vertical ? <GripHorizontal className="size-4" /> : <GripVertical className="size-4" />}
          </TooltipTrigger>
          <TooltipPopup side={popupSide}>
            <T>Drag to move to the top, right, or bottom</T>
          </TooltipPopup>
        </Tooltip>
        <RailButton
          tooltipSide={popupSide}
          label={gt({ context: "device home button" })`Home`}
          disabled={inputDisabled}
          onClick={() => handle?.pressButton("home")}
        >
          <Home />
        </RailButton>
        {props.platform === "android" ? (
          <>
            <RailButton
              tooltipSide={popupSide}
              label={gt({ context: "device back button" })`Back`}
              disabled={inputDisabled}
              onClick={() => handle?.pressButton("back")}
            >
              <ChevronLeft />
            </RailButton>
            <RailButton
              tooltipSide={popupSide}
              label={gt({ context: "Android recent apps button" })`Recents`}
              disabled={inputDisabled}
              onClick={() => handle?.pressButton("recents")}
            >
              <Square />
            </RailButton>
            {runsHostCommands ? (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={gt`Rotate device`}
                      disabled={controls.disabled}
                    />
                  }
                >
                  <RotateCcw />
                </MenuTrigger>
                <MenuPopup side={popupSide}>
                  <MenuItem
                    onClick={() => void controls.act({ type: "setOrientation", value: "portrait" })}
                  >
                    <T>Portrait</T>
                  </MenuItem>
                  <MenuItem
                    onClick={() =>
                      void controls.act({ type: "setOrientation", value: "landscape_left" })
                    }
                  >
                    <T>Landscape</T>
                  </MenuItem>
                </MenuPopup>
              </Menu>
            ) : null}
          </>
        ) : props.hostKind === "simlock" ? null : (
          <RailButton
            tooltipSide={popupSide}
            label={gt`Rotate device`}
            disabled={inputDisabled || !!view.keyboard?.attached}
            onClick={() => handle?.rotate()}
          >
            <RotateCcw />
          </RailButton>
        )}
        {runsHostCommands ? (
          <>
            <RailDivider />
            <RailButton
              tooltipSide={popupSide}
              label={
                nextAppearance === "light"
                  ? gt`Switch device to light mode`
                  : gt`Switch device to dark mode`
              }
              disabled={controls.disabled || !settings?.appearance}
              onClick={() => void controls.act({ type: "setAppearance", value: nextAppearance })}
            >
              {settings?.appearance === "dark" ? <SunIcon /> : <MoonIcon />}
            </RailButton>
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Device text size`}
                    title={gt`Device text size`}
                    disabled={controls.disabled || !settings?.textSize}
                  />
                }
              >
                <Type />
              </MenuTrigger>
              <MenuPopup side={popupSide} className="min-w-40">
                <MenuRadioGroup
                  value={settings?.textSize ?? ""}
                  onValueChange={(value) => {
                    if (
                      value === "small" ||
                      value === "default" ||
                      value === "large" ||
                      value === "extra-large"
                    )
                      void controls.act({ type: "setTextSize", value });
                  }}
                >
                  {(
                    [
                      ["small", msg("Small")],
                      ["default", msg("Default")],
                      ["large", msg("Large")],
                      ["extra-large", msg("Extra large")],
                    ] as const
                  ).map(([value, label]) => (
                    <MenuRadioItem key={value} value={value}>
                      <span className="flex items-center gap-2">
                        <span className="flex-1">{m(label)}</span>
                        <MenuRadioItemIndicator />
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
            <RailButton
              tooltipSide={popupSide}
              label={gt`Device tools`}
              pressed={props.toolsOpen}
              onClick={props.onTools}
            >
              <SlidersHorizontal />
            </RailButton>
          </>
        ) : null}
        {props.hostKind === "simlock" ? null : (
          <RailButton
            tooltipSide={popupSide}
            label={props.screenshotPending ? gt`Capturing screenshot` : gt`Save screenshot`}
            disabled={!view.streaming || props.screenshotPending}
            onClick={props.onScreenshot}
          >
            <Camera />
          </RailButton>
        )}
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={gt`More device actions`}
                title={gt`More device actions`}
              />
            }
          >
            <MoreHorizontal />
          </MenuTrigger>
          <MenuPopup side={popupSide} align="end">
            <MenuItem
              onPointerEnter={preloadThreadPreviewMiniPlayer}
              onFocus={preloadThreadPreviewMiniPlayer}
              onClick={props.onFloat}
            >
              <PictureInPicture2 />
              <T>Float device over chat</T>
            </MenuItem>
            <MenuItem onClick={props.onClose}>
              <X />
              <T>Close device panel</T>
            </MenuItem>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={props.onPowerOff}>
              <Power />
              {props.hostKind === "simlock" ? gt`Return device to the pool` : gt`Power off device`}
            </MenuItem>
          </MenuPopup>
        </Menu>
        <RailDivider />
        <RailButton
          tooltipSide={popupSide}
          label={view.phone ? gt`Restore 3D view` : gt`3D view`}
          pressed={view.phone}
          disabled={!view.streaming || !!view.phoneUnavailableReason}
          description={view.phoneUnavailableReason ?? undefined}
          onClick={view.phone ? view.resetView : view.showPhone}
        >
          <Box />
        </RailButton>
        <RailButton
          tooltipSide={popupSide}
          label={gt`Flat view`}
          pressed={!view.phone}
          disabled={!view.streaming}
          onClick={view.showFlat}
        >
          <Smartphone />
        </RailButton>
        {view.keyboard ? (
          <RailButton
            tooltipSide={popupSide}
            label={view.keyboard.attached ? gt`Detach Magic Keyboard` : gt`Attach Magic Keyboard`}
            pressed={view.keyboard.attached}
            onClick={view.keyboard.toggle}
          >
            <Keyboard />
          </RailButton>
        ) : null}
      </div>
      {view.foldingControls}
    </aside>
  );
}

const POPUP_SIDE = { right: "left", top: "bottom", bottom: "top" } as const;

const ARROW_POSITIONS: Readonly<Record<string, DeviceRailPosition>> = {
  ArrowUp: "top",
  ArrowRight: "right",
  ArrowDown: "bottom",
};

function RailDivider() {
  return (
    <div
      aria-hidden
      className="my-1 h-px w-5 shrink-0 bg-border/70 group-data-[orientation=horizontal]/rail:mx-1 group-data-[orientation=horizontal]/rail:my-0 group-data-[orientation=horizontal]/rail:h-5 group-data-[orientation=horizontal]/rail:w-px"
    />
  );
}

function RailButton(props: {
  tooltipSide: (typeof POPUP_SIDE)[DeviceRailPosition];
  label: string;
  description?: string | undefined;
  disabled?: boolean;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const button = (
    <Button
      size="icon-sm"
      variant={props.pressed ? "secondary" : "ghost"}
      aria-label={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  );
  return (
    <Tooltip>
      {props.disabled && props.description ? (
        <TooltipTrigger
          render={
            <span className="inline-flex" tabIndex={0} role="group" aria-label={props.label} />
          }
        >
          {button}
        </TooltipTrigger>
      ) : (
        <TooltipTrigger render={button} />
      )}
      <TooltipPopup side={props.tooltipSide}>{props.description ?? props.label}</TooltipPopup>
    </Tooltip>
  );
}
