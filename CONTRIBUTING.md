# Contributing to SpecRule

Thank you for your interest in contributing to **SpecRule**!

## Development Setup

Requirements: **Node.js >= 20.0.0** and **Git**.

```bash
git clone https://github.com/GodKillerIsVery666/SpecRule.git
cd SpecRule
npm install
npm run build
npm run test:fast    # Fast unit, parser, lexer, adapter & docs-consistency suites (~10s)
npm test             # Full test suite incl. real Git/Worktree E2E suites (~3-5 min)
```

## Engineering Discipline (Dogfooding SpecRule)

When proposing non-trivial features or fixes:
1. Follow TDD: write a failing test in `tests/` first, then implement the minimal change.
2. Keep modular source files strictly within the **800-line ceiling** enforced by `npm run lint:size` (`scripts/check-file-size.mjs`).
3. Run `npm run typecheck`, `npm run lint:size`, `npm run build`, `npm test`, and `node bin/specrule.js validate --all` after your final edit.
4. Ensure cross-platform compatibility (Windows, macOS, Linux) — use Node.js scripts instead of Bash-only scripts.

## Adding a New AI Coding Tool Adapter

Adding support for a new AI coding agent takes ~10 lines in `src/adapters/registry.ts`:
1. Append a `ToolAdapterDefinition` entry under the appropriate tier (`flagship`, `mainstream`, `china`, or `universal`) with honest `maturity` (`community` until end-to-end real-device verification).
2. Specify `detectPaths`, `skillsDir` (or `null` if it reads `.agents/skills/` natively), optional `commandsDir` / `ruleFile` / `instructionFile`.
3. Add convenient aliases to `TOOL_ALIASES`.
4. Add verification coverage in `tests/adapters.test.ts` and update the tool lists in `README.md`, `README_en.md`, and `ARCHITECTURE.md` (checked by `tests/docs-consistency.test.ts`).

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
