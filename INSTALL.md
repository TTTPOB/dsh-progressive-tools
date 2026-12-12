# Installation

This package targets Node ^24.22.3 || >=26.13.1, DSH 0.3.0-rc.1 and Cordis 4.2.0. It registers discovery tools on the host plane and composes progressive presentation with scoped root registries. It does not replace the PTC runtime or patch Harness source.

## Mount discovery once

Install this package as an ordinary dependency of the resolving profile with `autoInstallPeers: false`. Resolve DSH peers from the matching Host installation. Insert the main plugin once in the host composition:

```yaml
- insert:
    - id: progressive-tools
      name: dsh-progressive-tools
```

The bundled `cordis.patch.yml` inserts the same host row. Choose either the explicit row or the bundle, never both. The main plugin requires `tools`, `systemPrompt` and `llm` and provides `progressiveTools`, the shared disclosure configuration used by scoped root registries.

## Replace each preset's registry

Within **every Agent preset**, replace the upstream native/PTC registry row rather than adding another registry. Preserve that row's existing id and use the appropriate module name:

```yaml
# Inside a Native preset's entries:
- id: native-registry
  name: dsh-progressive-tools/native

# Inside a PTC preset's entries (not the same scope):
- id: ptc-registry
  name: dsh-progressive-tools/ptc
  config:
    maxParallelSubCalls: 10
    ptcNativeTools: []
```

Native has no configuration. PTC accepts upstream registry limits and requires a TypeScript `ptcRuntime`. Keep exactly one root per scope. The host row supplies shared disclosure rules to these roots.

Native requires the fork's `ctx.tools.setPresentationFilter` hook. Official DSH supports PTC with an empty exception list. To expose direct calls such as `context_compress`, configure `ptcNativeTools` on the PTC row and supply a fork `@deepseek-ai/dsh-tool-registry-ptc` with `directCallInstruction`. Missing capabilities fail at activation.

## Optional shared disclosure configuration

Override the host row to configure disclosure once for all progressive root registries:

```yaml
- id: progressive-tools
  config:
    toolDisclosureRules: []
    eagerTools: []
    maxSearchResults: 10
    maxDescribeTools: 10
    maxSummaryChars: 240
    maxQueryChars: 500
    maxToolNameChars: 200
    maxResultBytes: 1048576
```

See [Disclosure rules](README.md#disclosure-rules) for MCP-only disclosure. Unknown eager names fail assembly. Discovery intersects the captured step with live definitions.

## Verify

Inspect the composed configuration for one host discovery row and exactly one progressive registry in each intended preset. Native exposes discovery and eager tools, plus `invoke_tool` on adapters without native deferred loading. PTC exposes `run_code` and any admitted fork-native exceptions; its compact SDK declares discovery and eager tools. Native historical schema loading requires pi-ai `Models.streamSimple`, accurate capability flags and current-step metadata; otherwise the stable invocation fallback remains available.

Run `pnpm prepare:release`, `pnpm check`, then `pnpm release:pack && pnpm verify:consumer`. Official dependencies exercise the packed PTC registry without starting a Host. The source tests use a presentation-hook fixture on official packages and exercise native exceptions automatically when the matching fork is resolved.
