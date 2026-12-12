/** Native registry with host-configured progressive presentation. @module */
import type { Context } from '@deepseek-ai/cordis'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tool-registry-native'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import type {} from './index.ts'

interface PresentationTools {
  setPresentationFilter?: (filter: (definition: ToolDefinition, scope?: ScopeKey) => boolean | 'eager') => () => void
}

export const name = 'progressive-native-registry'
export const inject = ['tools', 'systemPrompt', 'progressiveTools']

/** Select this registry instead of the upstream native registry in the same scope. */
export function apply(ctx: Context): void {
  const tools: Context['tools'] & PresentationTools = ctx.tools
  if (typeof tools.setPresentationFilter !== 'function') {
    throw new Error('dsh-progressive-tools/native requires tools.setPresentationFilter from the DSH fork')
  }
  ctx.tools.setRoot(new NativeToolRegistry())
  ctx.progressiveTools.mount(ctx, 'native')
  tools.setPresentationFilter((definition, scope) => !ctx.progressiveTools.isNative(scope)
    || (ctx.progressiveTools.eager(definition) ? 'eager' : false))
}
