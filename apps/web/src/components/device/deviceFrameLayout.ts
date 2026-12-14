import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";

export const DeviceRailPosition = Schema.Literals(["right", "top", "bottom"]);
export type DeviceRailPosition = typeof DeviceRailPosition.Type;

export function useDeviceRailPosition() {
  return useLocalStorage("t3code:device-rail-position", "right", DeviceRailPosition);
}

export function fitDeviceFrame(
  aspect: number,
  width: number,
  height: number,
  inset: { readonly x: number; readonly y: number },
) {
  const availableWidth = Math.max(0, width - inset.x);
  const availableHeight = Math.max(0, height - inset.y);
  if (availableWidth === 0 || availableHeight === 0) return { width: 0, height: 0 };
  const byHeight = { width: availableHeight * aspect, height: availableHeight };
  return byHeight.width <= availableWidth
    ? byHeight
    : { width: availableWidth, height: availableWidth / aspect };
}
