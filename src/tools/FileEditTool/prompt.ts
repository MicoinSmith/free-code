import { isCompactLinePrefixEnabled } from '../../utils/file.js'
import { FILE_READ_TOOL_NAME } from '../FileReadTool/prompt.js'
import { MULTI_EDIT_TOOL_NAME } from '../MultiEditTool/constants.js'

export function getEditToolDescription(): string {
  return getDefaultEditDescription()
}

function getDefaultEditDescription(): string {
  const prefixFormat = isCompactLinePrefixEnabled()
    ? 'line number + tab'
    : 'spaces + line number + arrow'
  const minimalUniquenessHint =
    process.env.USER_TYPE === 'ant'
      ? `\n- Use the smallest old_string that's clearly unique — usually 2-4 adjacent lines is sufficient. Avoid including 10+ lines of context when less uniquely identifies the target.`
      : ''
  return `Performs exact string replacement in a file.

- You must use the ${FILE_READ_TOOL_NAME} tool at least once in the conversation before editing, or the call will fail.${minimalUniquenessHint}
- \`old_string\` must match the file exactly, including indentation, and be unique — the edit fails otherwise. Strip the Read line prefix (${prefixFormat}) before matching.
- \`replace_all: true\` replaces every occurrence instead.
- To change two or more places in the same file, use \`${MULTI_EDIT_TOOL_NAME}\` once instead of several separate \`Edit\` calls.`
}
