import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { inspectRuntime, type InspectionScope } from './inspect.js'

export { inspectRuntime } from './inspect.js'
export type {
  CheckResult,
  InspectionReport,
  InspectionScope,
  ModelInfo,
  RuntimeInfo,
  SessionInfo,
  SkillInfo,
  ToolInfo,
  WorkspaceInfo,
} from './inspect.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'capability-inspector'

/** Only the tool registry is required; every inspected capability is optional. */
export const inject = ['tools']

const scopeValues = ['summary', 'tools', 'models', 'skills', 'workspaces', 'sessions'] as const

function isInspectionScope(value: unknown): value is InspectionScope {
  return typeof value === 'string' && scopeValues.includes(value as InspectionScope)
}

/** Register the read-only inspect_dsh model tool. */
export function apply(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'inspect_dsh',
    description: 'Inspect the active DeepSeek Harness runtime and report available tools, models, skills, workspaces, and session persistence without revealing credentials or changing configuration.',
    parameters: {
      scope: {
        type: 'string',
        description: 'Optional report section: summary, tools, models, skills, workspaces, or sessions. Defaults to summary.',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const scope = args.scope === undefined ? 'summary' : args.scope
      if (!isInspectionScope(scope)) {
        throw new TypeError(`inspect_dsh: scope must be one of ${scopeValues.join(', ')}`)
      }
      return JSON.stringify(await inspectRuntime(ctx, scope, exec), null, 2)
    },
  }))
}
