# Contributing to SpecRule

Thank you for your interest in contributing to **SpecRule**!

## Development Setup

Requirements: **Node.js >= 20.0.0** and **Git**.

```bash
git clone https://github.com/GodKillerIsVery666/SpecRule.git
cd SpecRule
npm install
npm run build
npm test
```

## Engineering Discipline (Dogfooding SpecRule)

When proposing non-trivial features or fixes:
1. Follow TDD: write a failing test in `tests/` first, then implement the minimal change.
2. Run `npm run typecheck`, `npm run build`, `npm test`, and `node bin/specrule.js validate --all` after your final edit.
3. Ensure cross-platform compatibility (Windows, macOS, Linux) — use Node.js scripts instead of Bash-only scripts.

## Adding a New AI Coding Tool Adapter

Adding support for a new AI coding agent takes ~10 lines in `src/adapters/registry.ts`:
1. Append a `ToolAdapterDefinition` entry under the appropriate tier (`flagship`, `mainstream`, `china`, or `universal`).
2. Specify `detectPaths`, `skillsDir` (or `null` if it reads `.agents/skills/` natively), optional `commandsDir` / `ruleFile` / `instructionFile`.
3. Add convenient aliases to `TOOL_ALIASES`.
4. Add verification coverage in `tests/adapters.test.ts` and update the tool lists in `README.md` and `README_zh.md`.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
