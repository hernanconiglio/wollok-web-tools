// Mouse look for the optional first-person view: while the canvas has the pointer lock,
// horizontal mouse movement is accumulated between frames and sent to Wollok once per frame.

/** Some browsers report huge jumps in movementX (e.g. right after locking the pointer) */
export const MOUSE_LOOK_LIMIT = 200

export interface MouseLookAccumulator {
  add(dx: number): void
  /** The movement since the last take(), clipped to ±limit. Resets it to 0. */
  take(): number
}

export function createMouseLookAccumulator(limit = MOUSE_LOOK_LIMIT): MouseLookAccumulator {
  let accumulated = 0
  return {
    add(dx) { accumulated += dx },
    take() {
      const taken = Math.max(-limit, Math.min(limit, accumulated))
      accumulated = 0
      return taken
    },
  }
}