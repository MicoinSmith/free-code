import uniqBy from 'lodash-es/uniqBy.js';
import type { ScopedMcpServerConfig } from 'src/services/mcp/types.js';
import { getMcpToolsCommandsAndResources } from 'src/services/mcp/client.js';
import { logForDebugging } from '../utils/debug.js';

// Print-mode MCP batch connector: pushes pending servers into the headless
// store, then replaces them with connected/failed as each settles.
// Returns a closure bound to the caller's store (mirrors
// useManageMCPConnections so ToolSearch pending checks work).

export function createConnectMcpBatch(headlessStore: any) {
  return (configs: Record<string, ScopedMcpServerConfig>, label: string): Promise<void> => {
        if (Object.keys(configs).length === 0) return Promise.resolve();
        headlessStore.setState(prev => ({
          ...prev,
          mcp: {
            ...prev.mcp,
            clients: [...prev.mcp.clients, ...Object.entries(configs).map(([name, config]) => ({
              name,
              type: 'pending' as const,
              config
            }))]
          }
        }));
        return getMcpToolsCommandsAndResources(({
          client,
          tools,
          commands
        }) => {
          headlessStore.setState(prev => ({
            ...prev,
            mcp: {
              ...prev.mcp,
              clients: prev.mcp.clients.some(c => c.name === client.name) ? prev.mcp.clients.map(c => c.name === client.name ? client : c) : [...prev.mcp.clients, client],
              tools: uniqBy([...prev.mcp.tools, ...tools], 'name'),
              commands: uniqBy([...prev.mcp.commands, ...commands], 'name')
            }
          }));
        }, configs).catch(err => logForDebugging(`[MCP] ${label} connect error: ${err}`));
  };
}
