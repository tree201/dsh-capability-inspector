# DSH Capability Inspector

A read-only diagnostics plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

It registers an `inspect_dsh` tool that reports which runtime capabilities are currently available to the calling agent, including tools, model providers, skills, workspaces, and session persistence.

## Install from a local checkout

```sh
dsh plugin --profile web add /absolute/path/to/dsh-capability-inspector
dsh web
```

Then ask the agent:

> Inspect the current DSH runtime and summarize any warnings.

The tool never returns credential values and does not modify configuration.

## Development

```sh
pnpm install
pnpm run check
```

## Status

Early prototype. The first release diagnoses capabilities that expose supported public enumeration APIs. It does not inspect plugins that failed before this plugin loaded, and it does not automatically repair failures.
