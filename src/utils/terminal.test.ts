import { describe, expect, test } from 'bun:test'
import { isOutputLineTruncated } from './terminal.js'

describe('isOutputLineTruncated', () => {
  test('returns false for non-string tool results (MCP object payloads)', () => {
    // MCP tools return structured objects, not rendered text. This used to
    // throw on content.indexOf during render and take down the whole UI.
    expect(isOutputLineTruncated({ items: [1, 2, 3] } as unknown as string)).toBe(false)
    expect(isOutputLineTruncated([{ type: 'text' }] as unknown as string)).toBe(false)
    expect(isOutputLineTruncated(null as unknown as string)).toBe(false)
    expect(isOutputLineTruncated(undefined as unknown as string)).toBe(false)
    expect(isOutputLineTruncated(42 as unknown as string)).toBe(false)
  })

  test('returns false for content within three visible lines', () => {
    expect(isOutputLineTruncated('')).toBe(false)
    expect(isOutputLineTruncated('line one')).toBe(false)
    expect(isOutputLineTruncated('line one\nline two')).toBe(false)
    expect(isOutputLineTruncated('line one\nline two\nline three')).toBe(false)
  })

  test('returns true once content exceeds three lines', () => {
    expect(isOutputLineTruncated('1\n2\n3\n4\n5')).toBe(true)
    expect(isOutputLineTruncated('1\n2\n3\n4\n5\n6')).toBe(true)
  })

  test('treats a trailing newline as a terminator, not an extra line', () => {
    // Four newlines, but the last one ends the final visible line.
    expect(isOutputLineTruncated('1\n2\n3\n4\n')).toBe(false)
    expect(isOutputLineTruncated('1\n2\n3\n4\n5\n')).toBe(true)
  })
})
