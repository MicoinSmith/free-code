import uniqBy from 'lodash-es/uniqBy.js'
import type { McpSdkServerConfig, ScopedMcpServerConfig } from 'src/services/mcp/types.js'
import { prefetchAllMcpResources } from 'src/services/mcp/client.js'
import { logForDebugging } from '../utils/debug.js'
import { profileCheckpoint } from '../utils/startupProfiler.js'

// MCP startup phases: resolve/merge config sources, then kick the per-source
// resource prefetches and merge them with dedup. Extracted from runMainAction.

export async function resolveMcpConfigs(params: {
  mcpConfigPromise: Promise<{ servers: Record<string, ScopedMcpServerConfig> }>
  dynamicMcpConfig: Record<string, ScopedMcpServerConfig>
  mcpConfigStart: number
  mcpConfigResolvedMs: number | undefined
}): Promise<{
  allMcpConfigs: Record<string, ScopedMcpServerConfig>
  sdkMcpConfigs: Record<string, McpSdkServerConfig>
  regularMcpConfigs: Record<string, ScopedMcpServerConfig>
}> {
  const { mcpConfigPromise, dynamicMcpConfig, mcpConfigStart, mcpConfigResolvedMs } = params
  const {
    servers: existingMcpConfigs
  } = await mcpConfigPromise;
  logForDebugging(`[STARTUP] MCP configs resolved in ${mcpConfigResolvedMs}ms (awaited at +${Date.now() - mcpConfigStart}ms)`);
  // CLI flag (--mcp-config) should override file-based configs, matching settings precedence
  const allMcpConfigs = {
    ...existingMcpConfigs,
    ...dynamicMcpConfig
  };

  // Separate SDK configs from regular MCP configs
  const sdkMcpConfigs: Record<string, McpSdkServerConfig> = {};
  const regularMcpConfigs: Record<string, ScopedMcpServerConfig> = {};
  for (const [name, config] of Object.entries(allMcpConfigs)) {
    const typedConfig = config as ScopedMcpServerConfig | McpSdkServerConfig;
    if (typedConfig.type === 'sdk') {
      sdkMcpConfigs[name] = typedConfig as McpSdkServerConfig;
    } else {
      regularMcpConfigs[name] = typedConfig as ScopedMcpServerConfig;
    }
  }
  profileCheckpoint('action_mcp_configs_loaded');
  return { allMcpConfigs, sdkMcpConfigs, regularMcpConfigs };
}

export function startMcpResourcePrefetch(params: {
  isNonInteractiveSession: boolean
  regularMcpConfigs: Record<string, ScopedMcpServerConfig>
  claudeaiConfigPromise: Promise<Record<string, ScopedMcpServerConfig>>
}) {
  const { isNonInteractiveSession, regularMcpConfigs, claudeaiConfigPromise } = params
  // Prefetch MCP resources after trust dialog (this is where execution happens).
  // Interactive mode only: print mode defers connects until headlessStore exists
  // and pushes per-server (below), so ToolSearch's pending-client handling works
  // and one slow server doesn't block the batch.
  const localMcpPromise = isNonInteractiveSession ? Promise.resolve({
    clients: [],
    tools: [],
    commands: []
  }) : prefetchAllMcpResources(regularMcpConfigs);
  const claudeaiMcpPromise = isNonInteractiveSession ? Promise.resolve({
    clients: [],
    tools: [],
    commands: []
  }) : claudeaiConfigPromise.then(configs => Object.keys(configs).length > 0 ? prefetchAllMcpResources(configs) : {
    clients: [],
    tools: [],
    commands: []
  });
  // Merge with dedup by name: each prefetchAllMcpResources call independently
  // adds helper tools (ListMcpResourcesTool, ReadMcpResourceTool) via
  // local dedup flags, so merging two calls can yield duplicates. print.ts
  // already uniqBy's the final tool pool, but dedup here keeps appState clean.
  return Promise.all([localMcpPromise, claudeaiMcpPromise]).then(([local, claudeai]) => ({
    clients: [...local.clients, ...claudeai.clients],
    tools: uniqBy([...local.tools, ...claudeai.tools], 'name'),
    commands: uniqBy([...local.commands, ...claudeai.commands], 'name')
  }));
}
