import { feature } from 'bun:bundle';
import { setUserMsgOptIn } from '../bootstrap/state.js';
import { assertMinVersion } from '../utils/autoUpdater.js';
import { logForDebugging } from '../utils/debug.js';
import { initializeToolPermissionContext, parseToolListFromCLI, removeDangerousPermissions, stripDangerousPermissionsForAutoMode } from '../utils/permissions/permissionSetup.js';

// Tools opt-in + permission-context initialization phase for the default
// command. Extracted from runMainAction; warnings still print inline.

export async function resolveToolPermissionContext(params: {
  allowedTools: string[];
  disallowedTools: string[];
  baseTools: string[];
  permissionMode: any;
  allowDangerouslySkipPermissions: boolean;
  addDir: string[];
}): Promise<{ toolPermissionContext: any; overlyBroadBashPermissions: any[] }> {
  const { allowedTools, disallowedTools, baseTools, permissionMode, allowDangerouslySkipPermissions, addDir } = params;
    // SDK opt-in for SendUserMessage via --tools. All sessions require
    // explicit opt-in; listing it in --tools signals intent. Runs BEFORE
    // initializeToolPermissionContext so getToolsForDefaultPreset() sees
    // the tool as enabled when computing the base-tools disallow filter.
    // Conditional require avoids leaking the tool-name string into
    // external builds.
    if ((feature('KAIROS') || feature('KAIROS_BRIEF')) && baseTools.length > 0) {
      /* eslint-disable @typescript-eslint/no-require-imports */
      const {
        BRIEF_TOOL_NAME,
        LEGACY_BRIEF_TOOL_NAME
      } = require('../tools/BriefTool/prompt.js') as typeof import('../tools/BriefTool/prompt.js');
      const {
        isBriefEntitled
      } = require('../tools/BriefTool/BriefTool.js') as typeof import('../tools/BriefTool/BriefTool.js');
      /* eslint-enable @typescript-eslint/no-require-imports */
      const parsed = parseToolListFromCLI(baseTools);
      if ((parsed.includes(BRIEF_TOOL_NAME) || parsed.includes(LEGACY_BRIEF_TOOL_NAME)) && isBriefEntitled()) {
        setUserMsgOptIn(true);
      }
    }

    // This await replaces blocking existsSync/statSync calls that were already in
    // the startup path. Wall-clock time is unchanged; we just yield to the event
    // loop during the fs I/O instead of blocking it. See #19661.
    const initResult = await initializeToolPermissionContext({
      allowedToolsCli: allowedTools,
      disallowedToolsCli: disallowedTools,
      baseToolsCli: baseTools,
      permissionMode,
      allowDangerouslySkipPermissions,
      addDirs: addDir
    });
    let toolPermissionContext = initResult.toolPermissionContext;
    const {
      warnings,
      dangerousPermissions,
      overlyBroadBashPermissions
    } = initResult;

    // Handle overly broad shell allow rules for ant users (Bash(*), PowerShell(*))
    if ("external" === 'ant' && overlyBroadBashPermissions.length > 0) {
      for (const permission of overlyBroadBashPermissions) {
        logForDebugging(`Ignoring overly broad shell permission ${permission.ruleDisplay} from ${permission.sourceDisplay}`);
      }
      toolPermissionContext = removeDangerousPermissions(toolPermissionContext, overlyBroadBashPermissions);
    }
    if (feature('TRANSCRIPT_CLASSIFIER') && dangerousPermissions.length > 0) {
      toolPermissionContext = stripDangerousPermissionsForAutoMode(toolPermissionContext);
    }

    // Print any warnings from initialization
    warnings.forEach(warning => {
      // biome-ignore lint/suspicious/noConsole:: intentional console output
      console.error(warning);
    });
    void assertMinVersion();
  return { toolPermissionContext, overlyBroadBashPermissions };
}
