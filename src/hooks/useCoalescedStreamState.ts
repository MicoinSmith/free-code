import { startTransition, useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

/**
 * Longest gap between streaming-state commits. Model deltas arrive far faster
 * than a terminal frame (~100/s on a fast stream), and every commit re-renders
 * the whole REPL tree and recomputes Yoga layout. Left uncoalesced that work
 * saturates the event loop while a turn is running, so keystrokes queue behind
 * stream renders and typing feels laggy. Two commits per frame-throttle window
 * is visually indistinguishable from per-delta updates.
 */
export const STREAM_COMMIT_INTERVAL_MS = 32

export type CoalescedStreamState<T> = {
  /** Value last committed to React (what renders see). */
  value: T
  /** Latest value including deltas not yet committed. */
  latest: MutableRefObject<T>
  /** Apply an update; commits are coalesced and run at transition priority. */
  set: Dispatch<SetStateAction<T>>
  /** Apply an update immediately at urgent priority (turn boundaries). */
  reset: Dispatch<SetStateAction<T>>
}

type Options<T> = {
  commitIntervalMs?: number
  /** Updates matching this commit immediately instead of coalescing. */
  flushWhen?: (next: T) => boolean
}

function resolveUpdater<T>(updater: SetStateAction<T>, prev: T): T {
  return typeof updater === 'function' ? (updater as (prev: T) => T)(prev) : updater
}

/**
 * Streaming state that updates per token. `set` accumulates into a ref and
 * commits at most every `commitIntervalMs` inside `startTransition`, so an
 * urgent keystroke render can preempt a stream render instead of queuing
 * behind it. `reset` skips the queue for boundary transitions (end of stream,
 * turn teardown) where ordering with other state updates matters.
 */
export function useCoalescedStreamState<T>(
  initialValue: T,
  { commitIntervalMs = STREAM_COMMIT_INTERVAL_MS, flushWhen }: Options<T> = {},
): CoalescedStreamState<T> {
  const [value, setValue] = useState<T>(initialValue)
  const latestRef = useRef<T>(initialValue)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cancelPending = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  useEffect(() => cancelPending, [cancelPending])

  const set = useCallback<Dispatch<SetStateAction<T>>>(
    updater => {
      const next = resolveUpdater(updater, latestRef.current)
      latestRef.current = next
      if (flushWhen?.(next)) {
        cancelPending()
        setValue(() => next)
        return
      }
      if (timerRef.current === null) {
        timerRef.current = setTimeout(() => {
          timerRef.current = null
          const flushed = latestRef.current
          startTransition(() => setValue(() => flushed))
        }, commitIntervalMs)
      }
    },
    [cancelPending, commitIntervalMs, flushWhen],
  )

  const reset = useCallback<Dispatch<SetStateAction<T>>>(
    updater => {
      cancelPending()
      const next = resolveUpdater(updater, latestRef.current)
      latestRef.current = next
      setValue(() => next)
    },
    [cancelPending],
  )

  return { value, latest: latestRef, set, reset }
}
