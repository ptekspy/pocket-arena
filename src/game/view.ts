import type { DeviceKind } from '../core/device';
import { MOTE_LINK } from '../mote/machine';
import { HEARTH_LINK } from '../hearth/machine';
import type { EntityView } from './types';

/**
 * What one console type can show and how fast it can be told about it.
 * These numbers follow from the hardware and the client ROMs and are part
 * of the fixed device contract.
 */
export interface ViewProfile {
  kind: DeviceKind;
  /** An entity is in view when |dx| <= halfWidth and |dy| <= halfHeight. */
  halfWidth: number;
  halfHeight: number;
  /** Entity table slots in the client ROM. */
  slots: number;
  /** Bytes per tick the link toward the console may carry. */
  downBytesPerTick: number;
  /** Bytes per tick the link from the console may carry. */
  upBytesPerTick: number;
}

export const VIEW_PROFILES: Record<DeviceKind, ViewProfile> = {
  mote: {
    kind: 'mote',
    halfWidth: 30,
    halfHeight: 30,
    slots: 24,
    downBytesPerTick: MOTE_LINK.rxPerFrame,
    upBytesPerTick: 16,
  },
  hearth: {
    kind: 'hearth',
    halfWidth: 76,
    halfHeight: 56,
    slots: 64,
    downBytesPerTick: HEARTH_LINK.rxPerFrame,
    upBytesPerTick: 32,
  },
};

/** Is `e` inside the view rectangle of a console whose player stands at (cx, cy)? */
export function inView(profile: ViewProfile, cx: number, cy: number, e: EntityView): boolean {
  return Math.abs(e.x - cx) <= profile.halfWidth && Math.abs(e.y - cy) <= profile.halfHeight;
}

/** Chebyshev distance, the measure used to rank entities by closeness. */
export function viewDistance(cx: number, cy: number, e: EntityView): number {
  return Math.max(Math.abs(e.x - cx), Math.abs(e.y - cy));
}
