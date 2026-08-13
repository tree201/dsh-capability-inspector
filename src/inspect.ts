import type { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'

export type InspectionScope = 'summary' | 'tools' | 'models' | 'skills' | 'workspaces' | 'sessions'

export interface CheckResult<T> {
  status: 'available' | 'unavailable' | 'error'
  value?: T
  message?: string
}

export interface RuntimeInfo {
  platform: NodeJS.Platform
  architecture: string
  nodeVersion: string
  cwd: string
}

export interface ToolInfo {
  count: number
  names: string[]
}

export interface ProviderInfo {
  id: string
  name: string
  models: Array<{ id: string; name: string }>
  error?: string
}

export interface ModelInfo {
  providers: ProviderInfo[]
}

export interface SkillInfo {
  count: number
  complete: boolean
  skills: Array<{
    name: string
    provider: string
    modelInvocable: boolean
    userInvocable: boolean
  }>
}

export interface WorkspaceInfo {
  count: number
  workspaces: Array<{
    id: string
    title: string
    path: string
    status: 'ok' | 'missing-dir' | 'error'
    sessions: number
  }>
}

export interface SessionInfo {
  count: number
  supportsRawArtifacts: boolean
}

export interface InspectionReport {
  generatedAt: string
  runtime: RuntimeInfo
  tools?: CheckResult<ToolInfo>
  models?: CheckResult<ModelInfo>
  skills?: CheckResult<SkillInfo>
  workspaces?: CheckResult<WorkspaceInfo>
  sessions?: CheckResult<SessionInfo>
  warnings: string[]
}

interface ToolsService {
  schemas(scope?: unknown): Array<{ name: string }>
}

interface LlmService {
  listProviders(): Array<{ id: string; name: string }>
  listModels(provider: string): Promise<Array<{ id: string; name: string }>>
}

interface SkillsService {
  snapshot(options?: { cwd?: string; signal?: AbortSignal; scope?: unknown }): Promise<{
    complete: boolean
    skills: Array<{
      name: string
      provider: string
      invocation: { modelInvocable: boolean; userInvocable: boolean }
    }>
  }>
}

interface WorkspaceService {
  list(): Array<{
    id: string
    title: string
    path: string
    sessionIds: readonly unknown[]
    status(): Promise<'ok' | 'missing-dir'>
  }>
}

interface SessionPersistenceService {
  readonly supportsRawArtifacts: boolean
  list(signal?: AbortSignal): Promise<unknown[]>
}

function service<T>(ctx: Context, name: string): T | undefined {
  return ctx.get(name) as T | undefined
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function unavailable<T>(message: string): CheckResult<T> {
  return { status: 'unavailable', message }
}

function failed<T>(error: unknown): CheckResult<T> {
  return { status: 'error', message: errorMessage(error) }
}

function available<T>(value: T): CheckResult<T> {
  return { status: 'available', value }
}

export async function inspectRuntime(
  ctx: Context,
  scope: InspectionScope,
  exec?: Pick<ToolRunContext, 'agent' | 'signal'>,
): Promise<InspectionReport> {
  const report: InspectionReport = {
    generatedAt: new Date().toISOString(),
    runtime: {
      platform: process.platform,
      architecture: process.arch,
      nodeVersion: process.version,
      cwd: process.cwd(),
    },
    warnings: [],
  }

  const requested = (name: Exclude<InspectionScope, 'summary'>): boolean =>
    scope === 'summary' || scope === name

  if (requested('tools')) report.tools = inspectTools(ctx, exec?.agent)
  if (requested('models')) report.models = await inspectModels(ctx)
  if (requested('skills')) report.skills = await inspectSkills(ctx, exec)
  if (requested('workspaces')) report.workspaces = await inspectWorkspaces(ctx)
  if (requested('sessions')) report.sessions = await inspectSessions(ctx, exec?.signal)

  for (const [name, result] of Object.entries(report)) {
    if (name === 'runtime' || name === 'generatedAt' || name === 'warnings') continue
    if (result !== undefined && typeof result === 'object' && 'status' in result && result.status !== 'available') {
      report.warnings.push(`${name}: ${result.message ?? result.status}`)
    }
  }

  return report
}

function inspectTools(ctx: Context, agent?: unknown): CheckResult<ToolInfo> {
  const tools = service<ToolsService>(ctx, 'tools')
  if (tools === undefined) return unavailable('Tool registry is not configured for this profile.')
  try {
    const names = tools.schemas(agent).map(tool => tool.name).sort()
    return available({ count: names.length, names })
  } catch (error) {
    return failed(error)
  }
}

async function inspectModels(ctx: Context): Promise<CheckResult<ModelInfo>> {
  const llm = service<LlmService>(ctx, 'llm')
  if (llm === undefined) return unavailable('LLM registry is not configured for this profile.')
  try {
    const providers = await Promise.all(llm.listProviders().map(async (provider): Promise<ProviderInfo> => {
      try {
        const models = await llm.listModels(provider.id)
        return {
          id: provider.id,
          name: provider.name,
          models: models.map(model => ({ id: model.id, name: model.name })),
        }
      } catch (error) {
        return { id: provider.id, name: provider.name, models: [], error: errorMessage(error) }
      }
    }))
    return available({ providers })
  } catch (error) {
    return failed(error)
  }
}

async function inspectSkills(
  ctx: Context,
  exec?: Pick<ToolRunContext, 'agent' | 'signal'>,
): Promise<CheckResult<SkillInfo>> {
  const skills = service<SkillsService>(ctx, 'skills')
  if (skills === undefined) return unavailable('Skill registry is not configured for this profile.')
  try {
    const options: { cwd?: string; signal?: AbortSignal; scope?: unknown } = {}
    const cwd = exec?.agent?.session.header.cwd
    if (cwd !== undefined) options.cwd = cwd
    if (exec?.signal !== undefined) options.signal = exec.signal
    if (exec?.agent !== undefined) options.scope = exec.agent
    const snapshot = await skills.snapshot(options)
    return available({
      count: snapshot.skills.length,
      complete: snapshot.complete,
      skills: snapshot.skills.map(skill => ({
        name: skill.name,
        provider: skill.provider,
        modelInvocable: skill.invocation.modelInvocable,
        userInvocable: skill.invocation.userInvocable,
      })),
    })
  } catch (error) {
    return failed(error)
  }
}

async function inspectWorkspaces(ctx: Context): Promise<CheckResult<WorkspaceInfo>> {
  const registry = service<WorkspaceService>(ctx, 'workspaceRegistry')
  if (registry === undefined) return unavailable('Workspace registry is not configured for this profile.')
  try {
    const workspaces = await Promise.all(registry.list().map(async (workspace) => {
      let status: 'ok' | 'missing-dir' | 'error'
      try {
        status = await workspace.status()
      } catch {
        status = 'error'
      }
      return {
        id: String(workspace.id),
        title: workspace.title,
        path: workspace.path,
        status,
        sessions: workspace.sessionIds.length,
      }
    }))
    return available({ count: workspaces.length, workspaces })
  } catch (error) {
    return failed(error)
  }
}

async function inspectSessions(
  ctx: Context,
  signal?: AbortSignal,
): Promise<CheckResult<SessionInfo>> {
  const persistence = service<SessionPersistenceService>(ctx, 'sessionPersistence')
  if (persistence === undefined) return unavailable('Session persistence is not configured for this profile.')
  try {
    const sessions = await persistence.list(signal)
    return available({
      count: sessions.length,
      supportsRawArtifacts: persistence.supportsRawArtifacts,
    })
  } catch (error) {
    return failed(error)
  }
}
