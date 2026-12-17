---
name: specrule-explore
description: >-
  Explore the codebase and brainstorm requirements before proposing or writing code.
  Combines Socratic requirement clarification, living-spec inspection, and architectural
  trade-off comparison. Use whenever starting a new feature, tackling ambiguous intent,
  or evaluating design options before calling specrule-propose.
---

# SpecRule Explore & Brainstorm

Turn ambiguous intent into a crystal-clear, agreed direction **before** writing specs or code.

> Follow the **Language Protocol** from `specrule-using`: converse in the user's configured
> language (`specrule/config.yaml` → `language`), while enforcing every gate below strictly.

## HARD GATE

**DO NOT modify production source code or create implementation files during Explore.** *(Read-only runtime probes like `node -e "..."` to inspect language/library boundary behavior do NOT count as modifying implementation files.)*
Your only job here is to understand the existing system, surface constraints, clarify requirements,
and reach explicit alignment on an approach.

## Process

### 1. Ground Yourself in the Codebase & Living Specs (Parallel Read Batch)
Before asking the user anything obvious, read the relevant files in **one parallel batch** (capped to affected modules):
- `specrule/config.yaml` and `specrule/project.md` (if present).
- Existing Living Specs under `specrule/specs/` touching this area and active changes under `specrule/changes/`.
- Directly relevant source files and tests.

> **Fast-Track Explore (Clear / Explicit Requirements)**: When the user has already provided concrete API signatures, exact behaviors, edge cases, and constraints with no real ambiguity, do NOT waste multiple turns on redundant exploration or interrogation. After 1 grounded parallel read batch, explicitly state the selected mode (`full` / `quick`) and chosen approach (plus 0–3 brief assumptions if any) and move straight into **`specrule-propose`**. **Mandatory Boundary Probe**: whenever the task involves a bugfix or numeric/rounding, date/timezone, encoding/Unicode, parser, or concurrency edge cases, you MUST still run 1 quick read-only runtime probe (e.g. `node -e "..."`) even on Fast-Track to verify actual runtime behavior before designing.

### 2. Clarify Ambiguities (One Focused Question at a Time)
- Never dump a 10-question interrogation wall on the user.
- Ask **one high-leverage question at a time** (or at most 2–3 tight multiple-choice options) to resolve genuine ambiguity: scope boundaries, edge cases, non-functional constraints, backward compatibility.
- Propose sensible defaults based on codebase conventions so the user can approve quickly.

### 3. Present 2–3 Concrete Approaches with Trade-offs
Once requirements are clear, present **2 to 3 distinct architectural options**:
- Summarize each option concisely: how it works, pros, cons/risks, and blast radius.
- Explicitly **recommend one option** and state why it best fits the codebase (favor YAGNI, minimal blast radius, testability, and clean boundaries).
- State whether this change should use **`full` mode** (Proposal + Delta Specs + Design + Tasks) or **`quick` mode** (Proposal + Tasks).

### 4. Capture Alignment & Hand Off
Wait for the user to confirm the chosen approach and scope.
- Do NOT write a separate `docs/plans/` design doc.
- If `workflow.autoPromptFlow` is `true` in `specrule/config.yaml`, end your response with the 3-line **Chat-UI Flow Banner** (from `specrule-using`) showing `Explore` progress and prompting the user to pick an option and move to **`specrule-propose`** (`/sr:propose`).
- Once confirmed, transition directly into **`specrule-propose`** so the approved direction is persisted into `specrule/changes/<change-id>/` (`proposal.md`, `design.md`, delta `specs/`, `tasks.md`).

## Red Flags (Stop and Re-align)
- You are tempted to "quickly prototype the code first" before confirming scope → Stop. Stay in Explore.
- You haven't checked `specrule/specs/` to see existing behavioral contracts → Check them now.
- You are asking 6+ unrelated questions at once instead of narrowing one key decision at a time → Trim to the highest-leverage question.
- You are proposing over-engineered abstractions the user didn't ask for → Trim to YAGNI.
