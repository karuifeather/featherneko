/**
 * Decides which scroll offsets from the details tab lists may drive the collapsible hero.
 *
 * Only user-driven scrolling should collapse/fade the hero. On Android a list can be moved without
 * the user touching it (focus-into-view scrolls, pending content offsets replayed on layout, content
 * height changes while page data streams in). Such a jump of a couple hundred dp collapsed the hero
 * for ~1.5s on first open, dimming the CTA to ~50% and shifting the layout under the finger.
 *
 * Rules:
 * - An offset at (or above) the top is always accepted, so a settle back to 0 always restores the hero.
 * - While the user is interacting (dragging, the fling that follows a drag, or a short grace window
 *   after the finger lifts before the fling's momentum event arrives) every offset is accepted.
 * - Otherwise only offsets that move the hero toward expanded (smaller than the last accepted one)
 *   are accepted: content clamping can only lower the offset, while an unrequested programmatic
 *   scroll that raises it is ignored. Before the first drag since mount / tab swap / list swap the
 *   accepted offset is 0, so nothing can collapse the hero.
 * - Momentum without a preceding drag (e.g. an animated programmatic scroll) never counts as user input.
 */

/** Offsets at or below this (dp) count as "at the top". */
export const HERO_GATE_TOP_EPSILON = 1;
/** How long after a drag ends we keep following the list while waiting for the fling to start. */
export const HERO_GATE_POST_DRAG_GRACE_MS = 400;

export interface HeroScrollGate {
  /** The list swapped/remounted or the tab changed: the offset is 0 and no drag has happened yet. */
  reset(): void;
  onDragBegin(): void;
  onDragEnd(): void;
  onMomentumBegin(): void;
  onMomentumEnd(): void;
  /** Returns the offset the hero should follow, or null to ignore this scroll event. */
  accept(y: number): number | null;
}

export function createHeroScrollGate(now: () => number = Date.now): HeroScrollGate {
  let dragging = false;
  let momentum = false;
  /** A drag happened since the last reset (momentum only counts after one). */
  let dragged = false;
  let dragEndedAt = -Infinity;
  let lastAccepted = 0;

  const interacting = () =>
    dragging || momentum || (dragged && now() - dragEndedAt <= HERO_GATE_POST_DRAG_GRACE_MS);

  return {
    reset() {
      dragging = false;
      momentum = false;
      dragged = false;
      dragEndedAt = -Infinity;
      lastAccepted = 0;
    },
    onDragBegin() {
      dragging = true;
      dragged = true;
    },
    onDragEnd() {
      if (!dragging) return;
      dragging = false;
      dragEndedAt = now();
    },
    onMomentumBegin() {
      if (dragged) momentum = true;
    },
    onMomentumEnd() {
      momentum = false;
    },
    accept(y) {
      if (!Number.isFinite(y)) return null;
      if (y <= HERO_GATE_TOP_EPSILON) {
        lastAccepted = Math.max(0, y);
        return lastAccepted;
      }
      if (interacting() || y < lastAccepted) {
        lastAccepted = y;
        return y;
      }
      return null;
    },
  };
}
