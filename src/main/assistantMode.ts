import { feature } from 'bun:bundle'
import chalk from 'chalk'
import { checkHasTrustDialogAccepted } from '../utils/config.js'
import { setKairosActive } from '../bootstrap/state.js'

// Assistant / KAIROS mode activation for the default command. Extracted from
// runMainAction. Feature-gated module handles are passed in so this module
// stays free of the lazy-require singletons.
export async function resolveAssistantMode(params: {
  options: any
  assistantModule: any
  kairosGate: any
}): Promise<{ kairosEnabled: boolean; assistantTeamContext: any }> {
  const options = params.options
  const state = {
    assistantModule: params.assistantModule,
    kairosGate: params.kairosGate,
  }
  let kairosEnabled = false
  let assistantTeamContext: any
  if (feature('KAIROS') && (options as {
    assistant?: boolean;
  }).assistant && state.assistantModule) {
    // --assistant (Agent SDK daemon mode): force the latch before
    // isAssistantMode() runs below. The daemon has already checked
    // entitlement — don't make the child re-check tengu_kairos.
    state.assistantModule.markAssistantForced();
  }
  if (feature('KAIROS') && state.assistantModule?.isAssistantMode() &&
  // Spawned teammates share the leader's cwd + settings.json, so
  // isAssistantMode() is true for them too. --agent-id being set
  // means we ARE a spawned teammate (resolveWorktreeAndTeammateOptions
  // runs later in the option phase, so check the raw commander option) — don't
  // re-init the team or override teammateMode/proactive/brief.
  !(options as {
    agentId?: unknown;
  }).agentId && state.kairosGate) {
    if (!checkHasTrustDialogAccepted()) {
      // biome-ignore lint/suspicious/noConsole:: intentional console output
      console.warn(chalk.yellow('Assistant mode disabled: directory is not trusted. Accept the trust dialog and restart.'));
    } else {
      // Blocking gate check — returns cached `true` instantly; if disk
      // cache is false/missing, lazily inits GrowthBook and fetches fresh
      // (max ~5s). --assistant skips the gate entirely (daemon is
      // pre-entitled).
      kairosEnabled = state.assistantModule.isAssistantForced() || (await state.kairosGate.isKairosEnabled());
      if (kairosEnabled) {
        const opts = options as {
          brief?: boolean;
        };
        opts.brief = true;
        setKairosActive(true);
        // Pre-seed an in-process team so Agent(name: "foo") spawns
        // teammates without TeamCreate. Must run BEFORE setup() captures
        // the teammateMode snapshot (initializeAssistantTeam calls
        // setCliTeammateModeOverride internally).
        assistantTeamContext = await state.assistantModule.initializeAssistantTeam();
      }
    }
  }
  return { kairosEnabled, assistantTeamContext }
}
