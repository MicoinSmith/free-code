import { FILE_READ_TOOL_NAME } from '../FileReadTool/prompt.js'

export function getMultiEditDescription(): string {
  return `Apply multiple exact string replacements to a single file in one atomic operation.

Usage:
- You must use your \`${FILE_READ_TOOL_NAME}\` tool at least once in the conversation before editing. This tool will error if you attempt an edit without reading the file.
- Edits are applied in the order given. Each edit operates on the result of the previous edit, so later edits can target text produced by earlier ones.
- The whole call is atomic: if any edit fails to apply, no changes are written to disk.
- Each \`old_string\` must be unique in the file at the point it is applied. Provide more surrounding context to disambiguate, or set \`replace_all\` to true.
- Prefer this over several separate Edit calls when changing multiple, independent spots in the same file.`
}
