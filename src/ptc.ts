/** PTC registry with host-configured progressive SDK presentation. @module */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { PtcToolRegistry, Config as PtcConfig } from '@deepseek-ai/dsh-tool-registry-ptc'
import { RUN_CODE_NAME, type ToolStep } from '@deepseek-ai/dsh-tools'
import type {} from './index.ts'

/** PTC limits and optional native exceptions supplied by the DSH fork. */
export type Config = Partial<PtcConfig> & { ptcNativeTools?: string[] }
export const Config: z<Config> = z.intersect([PtcConfig, z.object({ ptcNativeTools: z.array(z.string().min(1)).default([]) })])

/** Keep the complete step bindings for dispatch; compact only the rendered SDK. */
export class ProgressivePtcRegistry extends PtcToolRegistry {
  constructor(private readonly owner: Context, config: Config = {}) {
    super(owner, { name: RUN_CODE_NAME, config, host: 'bound' })
    if (config.ptcNativeTools?.length && !('directCallInstruction' in this && typeof this.directCallInstruction === 'function')) {
      throw new Error('ptcNativeTools requires PtcToolRegistry.directCallInstruction from the DSH fork')
    }
  }

  override renderSdk(step: ToolStep): string {
    return this.owner.progressiveTools.renderSdk(this.owner, this.bindings(step.agent, step))
  }
}

export const name = 'progressive-ptc-registry'
export const inject = ['tools', 'systemPrompt', 'ptcRuntime', 'progressiveTools']

/** Select this registry instead of the upstream PTC registry in the same scope. */
export function apply(ctx: Context, config: Config): void {
  const registry = new ProgressivePtcRegistry(ctx, config)
  registry.mountRoot()
  ctx.progressiveTools.mount(ctx, registry)
}
