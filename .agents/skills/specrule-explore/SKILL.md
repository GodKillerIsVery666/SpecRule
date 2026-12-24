---
name: specrule-explore
description: >-
  Explore the codebase and brainstorm requirements before proposing or writing code.
  Combines Socratic requirement clarification, living-spec inspection, and architectural
  trade-off comparison. Use whenever starting a new feature, tackling ambiguous intent,
  or evaluating design options before calling specrule-propose.
---

# SpecRule Explore & Brainstorm

Turn ambiguous intent into a crystal-clear direction **before** editing production code.

> Follow the **Language Protocol** from `specrule-using`.

## HARD GATE

**DO NOT modify production source files during Explore.** *(Read-only runtime probes like `node -e "..."` and `specrule context` are allowed.)*

## Fast, Grounded Process

1. **Ground Before Asking (1 Parallel Batch)**:
   - Always inspect living specs (`specrule context [paths...]`, `<=80` lines) and directly affected code/tests **before asking** a single question — never ask anything the repo already answers.
2. **Fast-Track Exemption (`quick` & Clear Tasks — Anti-Over-Grilling)**:
   - **NEVER grill `quick` or clear localized tasks.** If a small fix fits clearly in one message, present the concise proposed change and default choices for direct approval instead of multi-round grilling (run 1 read-only probe first if numeric/date/encoding/concurrency).
3. **Structured Grilling Protocol (ONLY for Ambiguous / Multi-Branch / High-Risk `full` Tasks)**:
   - **Facts vs Decisions Hard Split**: Answer every factual question about code, config, runtime, or existing specs yourself via reads/tools — NEVER ask the user factual questions; put ONLY genuine business/architecture trade-offs to the user.
   - **Design Tree + Frontier (Max 2 Rounds + Explicit Skip)**: Group only settled-prerequisite frontier decisions per round (defer dependent branches to the next round). Cap questioning at **`<= 2` rounds** and explicitly let the user skip remaining open items using defaults.
   - **Low-Friction Format + Anti-Anchoring**: Format each frontier item as `❓ Q1 - <Title>` + `➡️ Recommended: <option>` + brief **Downside / Trade-off** on high-impact choices so replying `"yes / 全按推荐"` resolves the batch fast without laundering hidden assumptions into false consensus.
   - **Frontier Empty Gate**: Do not make silent business assumptions on unresolved high-risk branches; once the user confirms shared understanding (or accepts defaults), immediately persist decisions into durable SpecRule artifacts.
4. **Compare 2–3 Approaches & Clean Seams (When Non-Trivial)**:
   - Briefly compare trade-offs (blast radius, testable seams between domain logic & I/O, YAGNI) and recommend one option.
   - Only mention `specrule/GLOSSARY.md` if domain terminology conflicts surface — never require or auto-create it by default.
5. **Hand Off**:
   - Never write `docs/plans/`. Proceed into `specrule new <id> --mode full` (or `quick`) so every settled decision is persisted durably under `specrule/changes/<id>/`.
