// Lazy require accessors for teammate-related modules. Kept in one place so
// mainAction and the option-resolution phase share the same bindings.

export const getTeammateUtils = () =>
  require('../utils/teammate.js') as typeof import('../utils/teammate.js')
export const getTeammatePromptAddendum = () =>
  require('../utils/swarm/teammatePromptAddendum.js') as typeof import('../utils/swarm/teammatePromptAddendum.js')
export const getTeammateModeSnapshot = () =>
  require('../utils/swarm/backends/teammateModeSnapshot.js') as typeof import('../utils/swarm/backends/teammateModeSnapshot.js')
