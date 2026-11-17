import { isEnvTruthy } from '../../utils/envUtils.js'

// A model that edits the same file several times in a row should batch the
// changes into one MultiEdit call. This guard turns that preference into a
// deterministic tool error instead of relying on the model following the
// tool description.
const WINDOW_MS = 15_000
const MAX_BLOCKS = 2
const MAX_TRACKED_FILES = 20

type EditStreak = {
  count: number
  blocks: number
  lastEditAt: number
}

const streaksByScope = new Map<string, Map<string, EditStreak>>()

function remember(
  streaks: Map<string, EditStreak>,
  filePath: string,
  streak: EditStreak,
): void {
  // Re-insert so Map iteration order stays least-recently-used first.
  streaks.delete(filePath)
  streaks.set(filePath, streak)
  while (streaks.size > MAX_TRACKED_FILES) {
    const oldest = streaks.keys().next().value
    if (oldest === undefined) break
    streaks.delete(oldest)
  }
}

function buildMessage(filePath: string): string {
  return [
    '同一文件的多处修改要一次完成，不要连着发多个 Edit。',
    '请改用 MultiEdit 工具，把该文件剩余的改动合并到一次调用里：',
    `  MultiEdit({ file_path: "${filePath}", edits: [`,
    '    { old_string: "...", new_string: "..." },',
    '    { old_string: "...", new_string: "..." }',
    '  ]})',
    'edits 按顺序应用，全部成功才落盘（原子）。前一处改动已经写入，MultiEdit 里只放剩下的改动即可。',
  ].join('\n')
}

/**
 * Returns an error message when this Edit should be rejected in favour of a
 * single MultiEdit call, or null when the edit may proceed.
 *
 * The first edit to a file is always allowed. The next two within the window
 * are rejected; after that edits are allowed again so a non-compliant model
 * (or a genuinely single-line follow-up) can never stall the session.
 */
export function checkMultiEditGuard(
  scopeKey: string,
  filePath: string,
): string | null {
  if (isEnvTruthy(process.env.CLAUDE_SKIP_QUALITY_GATE)) return null

  const now = Date.now()
  let streaks = streaksByScope.get(scopeKey)
  if (!streaks) {
    streaks = new Map()
    streaksByScope.set(scopeKey, streaks)
  }

  for (const [path, streak] of streaks) {
    if (now - streak.lastEditAt > WINDOW_MS) streaks.delete(path)
  }

  const previous = streaks.get(filePath)
  const streak: EditStreak =
    previous && now - previous.lastEditAt <= WINDOW_MS
      ? {
          count: previous.count + 1,
          blocks: previous.blocks,
          lastEditAt: now,
        }
      : { count: 1, blocks: 0, lastEditAt: now }

  if (streak.count >= 2 && streak.blocks < MAX_BLOCKS) {
    streak.blocks += 1
    remember(streaks, filePath, streak)
    return buildMessage(filePath)
  }

  remember(streaks, filePath, streak)
  return null
}

/** Clears the streak after the model batches changes into one MultiEdit call. */
export function resetMultiEditGuard(scopeKey: string, filePath: string): void {
  const streaks = streaksByScope.get(scopeKey)
  if (!streaks) return
  streaks.delete(filePath)
  if (streaks.size === 0) streaksByScope.delete(scopeKey)
}
