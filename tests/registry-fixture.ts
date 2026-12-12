import type { Context } from '@deepseek-ai/cordis'
import { buildSessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import SessionData from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'

export const nativeExceptions = 'directCallInstruction' in PtcToolRegistry.prototype

export async function mountSessions(ctx: Context) {
  await ctx.plugin(SessionData)
  await ctx.plugin(SessionProjections)
  await ctx.plugin(SessionStore)
}

export async function sessionFor(ctx: Context, id: string) {
  const data = await ctx.sessionData.create(buildSessionHeader(SessionId(id)), {})
  ctx.effect(() => () => data.close())
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.effect(() => ctx.sessions.enter(session))
  ctx.sessions.announce(session)
  session.append('turn/start', { turn: 1 })
  return session
}

type Filter = (definition: ToolDefinition, scope?: ScopeKey) => boolean | 'eager'

/** Supply only the optional presentation hook when testing against official packages. */
class FixturePrompt extends SystemPrompt {
  filter?: Filter
  override tools(provider: Parameters<SystemPrompt['tools']>[0]) {
    return super.tools(context => {
      const result = provider(context)
      if (!this.filter) return result
      const schemas = result.schemas.flatMap(schema => {
        const definition = this.ctx.get('tools')!.get(schema.name, context.scope)!
        const decision = this.filter!(definition, context.scope)
        if (!decision) return []
        const { deferLoading: _deferLoading, ...eager } = schema
        return [decision === 'eager' ? eager : schema]
      })
      return { ...result, schemas }
    })
  }
}

class FixtureTools extends Tools {
  setPresentationFilter(filter: Filter) {
    const prompt = this.ctx.systemPrompt as FixturePrompt
    return this.ctx.effect(() => {
      prompt.filter = filter
      return () => { delete prompt.filter }
    })
  }
}

export const Prompt = 'setPresentationFilter' in Tools.prototype ? SystemPrompt : FixturePrompt
export const ToolRuntime = 'setPresentationFilter' in Tools.prototype ? Tools : FixtureTools
