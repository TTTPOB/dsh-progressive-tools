import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include, { applyEntryPatches } from '@deepseek-ai/cordis-plugin-include'
import type { PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import * as yaml from 'js-yaml'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { PtcRuntime } from '@deepseek-ai/dsh-ptc-runtime'
import type { PtcRunRequest, PtcRunResult } from '@deepseek-ai/dsh-ptc-runtime'
import LlmRuntime, { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope } from '@deepseek-ai/dsh-scope'
import { mountSessions, sessionFor, nativeExceptions, Prompt as SystemPrompt, ToolRuntime } from './registry-fixture.ts'
import { RUN_CODE_NAME, defineTool } from '@deepseek-ai/dsh-tools'
import * as SourceNative from '../src/native.ts'
import * as SourcePtc from '../src/ptc.ts'
import * as SourceDiscovery from '../src/index.ts'

const Discovery = process.env.DSH_EXAMPLE_MODE === 'lib'
  ? await import(/* @vite-ignore */ pathToFileURL(resolve('lib/index.js')).href)
  : SourceDiscovery

const Native = process.env.DSH_EXAMPLE_MODE === 'lib' ? await import(/* @vite-ignore */ pathToFileURL(resolve('lib/native.js')).href) : SourceNative
const Ptc = process.env.DSH_EXAMPLE_MODE === 'lib' ? await import(/* @vite-ignore */ pathToFileURL(resolve('lib/ptc.js')).href) : SourcePtc
let ptcExceptions: string[] = []
let root: string | undefined
let context: Context | undefined

interface FixtureState {
  wire: string[]
  sdk: string
  search: unknown
  hidden: unknown
  hasRunCode: boolean
  nativeWire: string[]
  nativeException: unknown
}
let state: FixtureState | undefined

class FixtureRuntime extends PtcRuntime {
  readonly language = 'typescript'
  readonly isolation = 'fixture'
  resolve(request: PtcRunRequest) {
    return { ...request, cwd: request.cwd ?? process.cwd(), timeoutMs: request.timeoutMs ?? 30_000 }
  }
  run(_request: PtcRunRequest): Promise<PtcRunResult> {
    return Promise.resolve({ output: [] })
  }
}

const FixturePlugin = {
  name: 'progressive-tools-loader-fixture',
  inject: ['tools', 'systemPrompt', 'sessions', 'sessionData', 'progressiveTools'],
  async apply(ctx: Context) {
    ctx.tools.register(defineTool({
      name: 'fixture_weather',
      description: 'Read current weather for one city.',
      parameters: { city: { type: 'string', required: true } },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      execute: args => Promise.resolve('sunny:' + args.city),
    }))
    ctx.tools.register(defineTool({
      name: 'fixture_write',
      description: 'Write fixture content.',
      parameters: { text: { type: 'string', required: true } },
      output: { schema: { type: 'boolean' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
      execute: () => Promise.resolve(true),
    }))
    await ctx.plugin(FixtureRuntime)

    const mountMode = async (id: string, mode: 'native' | 'ptc') => {
      const session = await sessionFor(ctx, id)
      const agent = { id: session.id, session } as unknown as Agent
      const scoped = createScope(ctx, agent)
      Object.assign(agent, { ctx: scoped.ctx })
      await scoped.ctx.plugin(mode === 'native' ? Native : Ptc, { ptcNativeTools: ptcExceptions })
      return { agent, assembly: await ctx.systemPrompt.assemble({ scope: agent, toolStep: ToolStep.capture(ctx.tools, agent) }) }
    }
    const code = await mountMode('loader-discovery-code', 'ptc')
    const native = await mountMode('loader-discovery-native', 'native')
    const agent = code.agent

    const call = async (name: string, args: unknown, owner = native.agent) => {
      const batch = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: ToolCallId('fixture-' + name), name, arguments: JSON.stringify(args) }],
        agent: owner, signal: new AbortController().signal })
      return batch.results[0]!.result
    }
    const search = await call(Discovery.SEARCH_TOOLS_NAME, { query: '*' })
    const hidden = await call('fixture_weather', { city: 'Paris' })
    if (search.isError || hidden.isError) throw new Error('fixture tools failed')
    const assembly = code.assembly
    state = {
      wire: assembly.tools.map(tool => tool.name),
      sdk: assembly.sections.find(section => section.name === 'tools:sdk')?.text ?? '',
      search: search.value,
      hidden: hidden.value,
      hasRunCode: assembly.tools.some(tool => tool.name === RUN_CODE_NAME),
      nativeWire: native.assembly.tools.map(tool => tool.name),
      nativeException: await call('fixture_write', { text: 'exception' }, agent),
    }
  },
}

afterEach(async () => {
  state = undefined
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('dsh-progressive-tools real Loader composition', () => {
  it.each([
    { selection: 'all', ptcNativeTools: [] },
    { selection: 'mcp', ptcNativeTools: [] },
    ...nativeExceptions ? [{ selection: 'all', ptcNativeTools: ['fixture_write'] }] : [],
  ])('loads independently with $selection disclosure and PTC exceptions $ptcNativeTools', async ({ selection, ptcNativeTools }) => {
    ptcExceptions = ptcNativeTools
    root = await mkdtemp(join(tmpdir(), 'dsh-progressive-tools-loader-'))
    const configPath = join(root, 'cordis.yml')
    const parsed = yaml.load(
      await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8'),
    )
    if (!Array.isArray(parsed)) throw new Error('bundle patch must be a top-level array')
    const warnings: string[] = []
    const { data: bundleRows } = applyEntryPatches([], parsed as PatchOptions[], (message, ...args) => {
      warnings.push([message, ...args].join(' '))
    })
    expect(warnings).toEqual([])
    expect(bundleRows).toEqual([{ id: 'progressive-tools', name: 'dsh-progressive-tools' }])
    await writeFile(configPath, yaml.dump([
      { id: 'system-prompt', name: 'test-system-prompt' },
      { id: 'llm', name: 'test-llm' },
      { id: 'tools', name: 'test-tools' },
      ...bundleRows.map(row => ({ ...row, config: { maxSearchResults: 1, toolDisclosureRules: selection === 'mcp' ? [{ glob: '*', disclosure: 'eager' }, { glob: 'mcp__*', disclosure: 'deferred' }] : [] } })),
      { id: 'fixture', name: 'test-fixture' },
    ], { noRefs: true }))

    const ctx = new Context()
    await mountSessions(ctx)
    context = ctx
    ctx.baseUrl = pathToFileURL(root).href + '/'
    await ctx.plugin(Loader)
    ctx.loader.builtins.include = Include
    const modules = new Map<string, unknown>([
      ['test-system-prompt', SystemPrompt],
      ['test-llm', LlmRuntime],
      ['test-tools', ToolRuntime],
      ['dsh-progressive-tools', Discovery],
      ['test-fixture', FixturePlugin],
    ])
    ctx.loader.internal = {
      version: 'v2',
      async import(specifier: string) {
        if (!modules.has(specifier)) throw new Error('unexpected Loader import: ' + specifier)
        return modules.get(specifier)
      },
    } as unknown as NonNullable<typeof ctx.loader.internal>
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
    await ctx.loader.await()

    expect(state).toBeDefined()
    expect(state?.wire).toEqual([...ptcNativeTools, RUN_CODE_NAME])
    expect(state?.nativeException).toMatchObject(ptcNativeTools.length > 0
      ? { isError: false, value: true }
      : { isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
    expect(state?.sdk).toContain(Discovery.SEARCH_TOOLS_NAME)
    expect(state?.sdk).toContain(Discovery.DESCRIBE_TOOLS_NAME)
    const ordinary = selection === 'mcp' ? ['fixture_weather', 'fixture_write'] : []
    expect(state?.sdk.includes('fixture_weather')).toBe(selection === 'mcp')
    expect(state?.search).toMatchObject({
      total: selection === 'mcp' ? 0 : 2,
      truncated: false,
      matches: selection === 'mcp' ? [] : [{ name: 'fixture_weather' }, { name: 'fixture_write' }],
    })
    expect(state?.hidden).toBe('sunny:Paris')
    expect(state?.hasRunCode).toBe(true)
    expect(state?.nativeWire.toSorted()).toEqual([...ordinary, Discovery.SEARCH_TOOLS_NAME, Discovery.DESCRIBE_TOOLS_NAME, Discovery.INVOKE_TOOL_NAME].sort())
  })
})
