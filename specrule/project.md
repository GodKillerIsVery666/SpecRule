# Project Context — SpecRule

> SpecRule dogfoods its own specification library under `specrule/specs/`.

## Overview
SpecRule fuses **Spec-Driven Governance (OpenSpec)** and **Disciplined Agentic Execution (Superpowers)** into a single, zero-conflict open-source framework supporting 22 AI coding tools.

## Tech Stack & Structure
- Runtime: Node.js >= 20, TypeScript (ESM, strict + `noUncheckedIndexedAccess`)
- Test Runner: Vitest 5
- Core Engine: `src/core/` (parser, delta merger, unified diff, deterministic verifier, validator, change manager)
- Adapters & Skills: `skills/specrule-*/SKILL.md`, `hooks/`, `src/adapters/`

## Engineering Conventions & Guardrails
- Cross-platform first: every CLI command and hook script MUST run natively on Windows, macOS, and Linux without Bash-only dependencies.
- Never overwrite user content in `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, or `.claude/settings.json`.
- Practice strict TDD and fresh command verification on every change.

## Standard Verification Commands
- Test: `npm test`
- Typecheck: `npm run typecheck`
- Build: `npm run build`
