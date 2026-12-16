---
name: specrule-debug
description: >-
  Systematic 4-phase root-cause debugging for bugs, test failures, build errors, and
  unexpected behavior. Enforces evidence gathering and hypothesis verification before
  attempting any fix. Use whenever encountering a failure instead of guessing patches.
---

# SpecRule Systematic Debugging

## THE IRON LAW

```text
NO FIXES WITHOUT ROOT CAUSE INVESTIGATION FIRST.
```

Symptom-patching and guesswork waste time and create secondary regressions.

## Four Mandatory Phases

### Phase 1: Reproduce & Gather Evidence
1. Read the complete error message, stack trace, exit code, and failing line numbers.
2. Reproduce the failure deterministically via a single command or minimal test case.
3. Check recent changes (`git diff`, `git log -n 5`) and environment differences (OS, Node/runtime version, env vars, working directory).
4. Record the exact reproduction command and failure output in `evidence.md` (if inside a change).

### Phase 2: Trace Root Cause (Data Flow & Boundaries)
1. Compare the broken path against a known working path or living spec (`specrule/specs/`).
2. Trace backward from the failure point to the earliest place where bad state or violated assumptions enter.
3. At multi-component boundaries (CLI → Core, API → DB, Parser → Merger), inspect inputs and outputs explicitly instead of assuming which layer is wrong.

### Phase 3: Form & Test a Single Hypothesis
1. State ONE explicit, falsifiable hypothesis:
   *"I expect `<X>` is causing `<Y>` because `<Z>`."*
2. Design the smallest check (diagnostic log, targeted unit test, or assertion) that proves or disproves it.
3. If the check disproves your hypothesis, **stop**, revise your model from evidence, and formulate a new hypothesis. Never stack speculative edits.

### Phase 4: Regression Test First, Then Minimal Fix
1. Write a failing automated regression test capturing the exact root cause (**RED** — `specrule-tdd`).
2. Apply the smallest root-cause fix (**GREEN**).
3. Run the full relevant test suite (`specrule-verify`) to prove zero regressions.

## Common Rationalizations (All Invalid)

| Excuse | Reality |
| :--- | :--- |
| "Let me try one quick tweak to see if it fixes it" | Blind tweaks mask symptoms, introduce regressions, and waste more time than reading the root cause. |
| "It's probably a flaky test / cache issue" | Never dismiss a failure as flaky without reproducing and proving the root trigger. |
| "I'll change 3 things at once to save a round-trip" | Multi-variable edits destroy causality — you won't know which change fixed or broke what. |

## The 3-Strike Architecture Escalation Rule

If **3 consecutive fix attempts fail**:
- **STOP patching immediately.**
- The problem is almost certainly an architectural or spec-level misunderstanding, not a typo.
- Summarize all gathered evidence and failed hypotheses for the user, and revisit `design.md` or `specrule-explore` before touching code again.
