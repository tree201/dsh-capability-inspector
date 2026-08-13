import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as Inspector from '../src/index.js'
import { inspectRuntime } from '../src/inspect.js'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

async function createContext(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  return ctx
}

function provide(ctx: Context, name: string, value: unknown): void {
  ctx.provide(name, value)
}

describe('inspectRuntime', () => {
  it('reports optional capabilities as unavailable in a minimal profile', async () => {
    const ctx = await createContext()

    const report = await inspectRuntime(ctx, 'summary')

    expect(report.tools).toMatchObject({ status: 'available' })
    expect(report.models).toEqual({
      status: 'unavailable',
      message: 'LLM registry is not configured for this profile.',
    })
    expect(report.skills?.status).toBe('unavailable')
    expect(report.workspaces?.status).toBe('unavailable')
    expect(report.sessions?.status).toBe('unavailable')
    expect(report.warnings).toHaveLength(4)
  })

  it('enumerates available models, skills, workspaces, and sessions', async () => {
    const ctx = await createContext()
    provide(ctx, 'llm', {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
    })
    provide(ctx, 'skills', {
      snapshot: async () => ({
        complete: true,
        skills: [{
          name: 'review',
          provider: 'filesystem',
          invocation: { modelInvocable: true, userInvocable: true },
        }],
      }),
    })
    provide(ctx, 'workspaceRegistry', {
      list: () => [{
        id: 'workspace-1',
        title: 'Example',
        path: '/work/example',
        sessionIds: ['session-1'],
        status: async () => 'ok' as const,
      }],
    })
    provide(ctx, 'sessionPersistence', {
      supportsRawArtifacts: true,
      list: async () => [{ id: 'session-1' }],
    })

    const report = await inspectRuntime(ctx, 'summary')

    expect(report.models?.value?.providers).toEqual([{
      id: 'deepseek',
      name: 'DeepSeek',
      models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
    }])
    expect(report.skills?.value).toMatchObject({ count: 1, complete: true })
    expect(report.workspaces?.value?.workspaces[0]).toMatchObject({
      title: 'Example',
      status: 'ok',
      sessions: 1,
    })
    expect(report.sessions?.value).toEqual({ count: 1, supportsRawArtifacts: true })
    expect(report.warnings).toEqual([])
  })

  it('keeps other providers visible when one model catalog fails', async () => {
    const ctx = await createContext()
    provide(ctx, 'llm', {
      listProviders: () => [
        { id: 'healthy', name: 'Healthy' },
        { id: 'broken', name: 'Broken' },
      ],
      listModels: async (provider: string) => {
        if (provider === 'broken') throw new Error('catalog unavailable')
        return [{ id: 'model-1', name: 'Model One' }]
      },
    })

    const report = await inspectRuntime(ctx, 'models')

    expect(report.models?.status).toBe('available')
    expect(report.models?.value?.providers).toEqual([
      { id: 'healthy', name: 'Healthy', models: [{ id: 'model-1', name: 'Model One' }] },
      { id: 'broken', name: 'Broken', models: [], error: 'catalog unavailable' },
    ])
  })
})

describe('plugin', () => {
  it('registers the inspect_dsh tool', async () => {
    const ctx = await createContext()

    await ctx.plugin(Inspector)

    expect(ctx.tools.schemas().map(tool => tool.name)).toContain('inspect_dsh')
  })
})
