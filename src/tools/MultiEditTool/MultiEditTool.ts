import { dirname, isAbsolute } from 'path'
import { clearDeliveredDiagnosticsForFile } from '../../services/lsp/LSPDiagnosticRegistry.js'
import { getLspServerManager } from '../../services/lsp/manager.js'
import { notifyVscodeFileUpdated } from '../../services/mcp/vscodeSdkMcp.js'
import { resetMultiEditGuard } from '../../services/tools/multiEditGuard.js'
import { diagnosticTracker } from '../../services/diagnosticTracking.js'
import type { ToolDef, ToolUseContext } from '../../Tool.js'
import { buildTool } from '../../Tool.js'
import { isENOENT } from '../../utils/errors.js'
import { getDisplayPath, getFileModificationTime, writeTextContent } from '../../utils/file.js'
import { fileHistoryEnabled, fileHistoryTrackEdit } from '../../utils/fileHistory.js'
import { type LineEndingType, readFileSyncWithMetadata } from '../../utils/fileRead.js'
import { logFileOperation } from '../../utils/fileOperationAnalytics.js'
import { formatFileSize } from '../../utils/format.js'
import { getFsImplementation } from '../../utils/fsOperations.js'
import { expandPath } from '../../utils/path.js'
import { checkWritePermissionForTool, matchingRuleForInput } from '../../utils/permissions/filesystem.js'
import { matchWildcardPattern } from '../../utils/permissions/shellRuleMatching.js'
import { getPatchFromContents } from '../../utils/diff.js'
import { convertLeadingTabsToSpaces } from '../../utils/file.js'
import {
  applyEditToFile,
  findActualString,
  preserveQuoteStyle,
} from '../FileEditTool/utils.js'
import { MULTI_EDIT_TOOL_NAME } from './constants.js'
import { getMultiEditDescription } from './prompt.js'
import {
  type MultiEditEdit,
  type MultiEditInput,
  type MultiEditOutput,
  inputSchema,
  outputSchema,
} from './types.js'

// Same ceiling as the single Edit tool (1 GiB).
const MAX_EDIT_FILE_SIZE = 1024 * 1024 * 1024

class MultiEditError extends Error {}

type NormalizedEdit = {
  old_string: string
  new_string: string
  replace_all: boolean
}

/**
 * Applies every edit to an in-memory copy, in order. Throws MultiEditError on
 * the first edit that cannot be applied -- nothing has been written at that
 * point, so the whole call stays atomic.
 */
function simulateEdits(
  content: string,
  edits: MultiEditEdit[],
): { updatedFile: string; normalized: NormalizedEdit[] } {
  let updated = content
  const normalized: NormalizedEdit[] = []

  for (const [index, edit] of edits.entries()) {
    const label = `Edit #${index + 1}`

    if (edit.old_string === '') {
      throw new MultiEditError(
        `${label}: old_string must not be empty. MultiEdit cannot create files -- use Write for that.`,
      )
    }
    if (edit.old_string === edit.new_string) {
      throw new MultiEditError(
        `${label}: old_string and new_string are identical, so there is nothing to change.`,
      )
    }

    const actualOldString = findActualString(updated, edit.old_string)
    if (!actualOldString) {
      throw new MultiEditError(
        `${label}: string to replace not found in file.\nString: ${edit.old_string}`,
      )
    }

    const replaceAll = edit.replace_all ?? false
    const matches = updated.split(actualOldString).length - 1
    if (matches > 1 && !replaceAll) {
      throw new MultiEditError(
        `${label}: found ${matches} matches, but replace_all is false. Add more context to disambiguate, or set replace_all to true.\nString: ${edit.old_string}`,
      )
    }

    const actualNewString = preserveQuoteStyle(
      edit.old_string,
      actualOldString,
      edit.new_string,
    )
    updated = applyEditToFile(
      updated,
      actualOldString,
      actualNewString,
      replaceAll,
    )
    normalized.push({
      old_string: actualOldString,
      new_string: actualNewString,
      replace_all: replaceAll,
    })
  }

  return { updatedFile: updated, normalized }
}

function readFileForEdit(absoluteFilePath: string): {
  content: string
  fileExists: boolean
  encoding: BufferEncoding
  lineEndings: LineEndingType
} {
  try {
    const meta = readFileSyncWithMetadata(absoluteFilePath)
    return {
      content: meta.content,
      fileExists: true,
      encoding: meta.encoding,
      lineEndings: meta.lineEndings,
    }
  } catch (e) {
    if (isENOENT(e)) {
      return {
        content: '',
        fileExists: false,
        encoding: 'utf8',
        lineEndings: 'LF',
      }
    }
    throw e
  }
}

export const MultiEditTool = buildTool({
  name: MULTI_EDIT_TOOL_NAME,
  searchHint: 'apply several edits to one file atomically',
  maxResultSizeChars: 100_000,
  strict: true,
  async description() {
    return 'A tool for applying multiple edits to a single file'
  },
  async prompt() {
    return getMultiEditDescription()
  },
  userFacingName() {
    return MULTI_EDIT_TOOL_NAME
  },
  get inputSchema() {
    return inputSchema()
  },
  get outputSchema() {
    return outputSchema()
  },
  toAutoClassifierInput(input) {
    return `${input.file_path}: ${input.edits.map(e => e.new_string).join(' | ')}`
  },
  getPath(input): string {
    return input.file_path
  },
  backfillObservableInput(input) {
    if (typeof input.file_path === 'string') {
      input.file_path = expandPath(input.file_path)
    }
  },
  async preparePermissionMatcher({ file_path }) {
    return pattern => matchWildcardPattern(pattern, file_path)
  },
  async checkPermissions(input, context) {
    const appState = context.getAppState()
    return checkWritePermissionForTool(
      MultiEditTool,
      input,
      appState.toolPermissionContext,
    )
  },
  // The UI prints `userFacingName` (`MultiEdit`) followed by `(<summary>)`, so
  // the summary must be the path only -- returning `MultiEdit(path)` here
  // renders as `MultiEdit(MultiEdit(path))`.
  renderToolUseMessage(input, { verbose }) {
    if (!input.file_path) {
      return ''
    }
    return verbose ? input.file_path : getDisplayPath(input.file_path)
  },
  async validateInput(input: MultiEditInput, toolUseContext: ToolUseContext) {
    const fullFilePath = expandPath(input.file_path)

    const appState = toolUseContext.getAppState()
    const denyRule = matchingRuleForInput(
      fullFilePath,
      appState.toolPermissionContext,
      'edit',
      'deny',
    )
    if (denyRule !== null) {
      return {
        result: false,
        behavior: 'ask',
        message:
          'File is in a directory that is denied by your permission settings.',
        errorCode: 2,
      }
    }

    // Skip filesystem ops for UNC paths (Windows NTLM credential leak).
    if (fullFilePath.startsWith('\\\\') || fullFilePath.startsWith('//')) {
      return { result: true }
    }

    const fs = getFsImplementation()
    try {
      const { size } = await fs.stat(fullFilePath)
      if (size > MAX_EDIT_FILE_SIZE) {
        return {
          result: false,
          behavior: 'ask',
          message: `File is too large to edit (${formatFileSize(size)}). Maximum editable file size is ${formatFileSize(MAX_EDIT_FILE_SIZE)}.`,
          errorCode: 10,
        }
      }
    } catch (e) {
      if (!isENOENT(e)) throw e
    }

    const { content, fileExists } = readFileForEdit(fullFilePath)
    if (!fileExists) {
      return {
        result: false,
        behavior: 'ask',
        message: `File does not exist: ${fullFilePath}. Use Write to create a new file.`,
        meta: { isFilePathAbsolute: String(isAbsolute(input.file_path)) },
        errorCode: 8,
      }
    }

    const lastRead = toolUseContext.readFileState.get(fullFilePath)
    if (!lastRead || lastRead.isPartialView) {
      return {
        result: false,
        behavior: 'ask',
        message: 'File has not been read yet. Read it first before writing to it.',
        meta: { isFilePathAbsolute: String(isAbsolute(input.file_path)) },
        errorCode: 6,
      }
    }

    try {
      simulateEdits(content, input.edits)
    } catch (e) {
      if (e instanceof MultiEditError) {
        return {
          result: false,
          behavior: 'ask',
          message: e.message,
          meta: { isFilePathAbsolute: String(isAbsolute(input.file_path)) },
          errorCode: 8,
        }
      }
      throw e
    }

    resetMultiEditGuard(toolUseContext.agentId ?? 'main', fullFilePath)
    return { result: true }
  },
  async call(
    input: MultiEditInput,
    {
      readFileState,
      userModified,
      updateFileHistoryState,
    }: ToolUseContext,
    _,
    parentMessage,
  ) {
    const fs = getFsImplementation()
    const absoluteFilePath = expandPath(input.file_path)

    await diagnosticTracker.beforeFileEdited(absoluteFilePath)

    // Parent dir + backup must stay outside the read-modify-write section.
    await fs.mkdir(dirname(absoluteFilePath))
    if (fileHistoryEnabled()) {
      await fileHistoryTrackEdit(
        updateFileHistoryState,
        absoluteFilePath,
        parentMessage.uuid,
      )
    }

    // Load current state and confirm nothing changed since the last read.
    // Keep this section free of awaits to preserve atomicity.
    const {
      content: originalFileContents,
      fileExists,
      encoding,
      lineEndings: endings,
    } = readFileForEdit(absoluteFilePath)

    if (!fileExists) {
      throw new Error(`File does not exist: ${absoluteFilePath}`)
    }

    const lastWriteTime = getFileModificationTime(absoluteFilePath)
    const lastRead = readFileState.get(absoluteFilePath)
    if (!lastRead || lastWriteTime > lastRead.timestamp) {
      const isFullRead =
        lastRead?.offset === undefined && lastRead?.limit === undefined
      const contentUnchanged =
        isFullRead && originalFileContents === lastRead?.content
      if (!contentUnchanged) {
        throw new Error(
          'File has been unexpectedly modified. Read it again before attempting to write it.',
        )
      }
    }

    // Validate + apply every edit in memory before touching the disk.
    const { updatedFile, normalized } = simulateEdits(
      originalFileContents,
      input.edits,
    )
    const patch = getPatchFromContents({
      filePath: absoluteFilePath,
      oldContent: convertLeadingTabsToSpaces(originalFileContents),
      newContent: convertLeadingTabsToSpaces(updatedFile),
    })

    writeTextContent(absoluteFilePath, updatedFile, encoding, endings)

    const lspManager = getLspServerManager()
    if (lspManager) {
      clearDeliveredDiagnosticsForFile(`file://${absoluteFilePath}`)
      lspManager.changeFile(absoluteFilePath, updatedFile).catch(() => {})
      lspManager.saveFile(absoluteFilePath).catch(() => {})
    }

    notifyVscodeFileUpdated(absoluteFilePath, originalFileContents, updatedFile)

    readFileState.set(absoluteFilePath, {
      content: updatedFile,
      timestamp: getFileModificationTime(absoluteFilePath),
      offset: undefined,
      limit: undefined,
    })

    logFileOperation({
      operation: 'edit',
      tool: 'MultiEditTool',
      filePath: absoluteFilePath,
    })

    return {
      data: {
        filePath: input.file_path,
        editsApplied: normalized.length,
        originalFile: originalFileContents,
        structuredPatch: patch,
        userModified: userModified ?? false,
      } satisfies MultiEditOutput,
    }
  },
  mapToolResultToToolResultBlockParam(data, toolUseID) {
    const modifiedNote = data.userModified
      ? '  The user modified your proposed changes before accepting them. '
      : ''
    return {
      tool_use_id: toolUseID,
      type: 'tool_result',
      content: `The file ${data.filePath} has been updated successfully with ${data.editsApplied} edit${data.editsApplied === 1 ? '' : 's'}${modifiedNote}.`,
    }
  },
} satisfies ToolDef<ReturnType<typeof inputSchema>, MultiEditOutput>)
