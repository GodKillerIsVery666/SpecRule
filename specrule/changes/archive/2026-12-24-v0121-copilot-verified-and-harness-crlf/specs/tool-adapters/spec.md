# Delta Specification: tool-adapters

## ADDED Requirements

### Requirement: GitHub Copilot (`copilot`) Level-2 Promotion, CRLF-Normalized Sandbox Verification, and Thinking-Language Directive
`copilot` (`GitHub Copilot`) MUST be promoted to `maturity: 'verified'` (`10 verified core + 14 experimental community`) backed by recorded real-device Level-2 session evidence (`GitHub Copilot Desktop 1.8.0`), `scripts/prepare-ide-level2-sandbox.mjs` MUST normalize `\r\n` → `\n` when hashing text files so Windows Git worktree checkouts pass without false positives while rejecting any real tampering, and `renderLanguageProtocol` MUST include thinking/reasoning summaries in user-language consistency guidance.

#### Scenario [S1]: Promote copilot to verified (10 verified + 14 community) with recorded Level-2 evidence and synced 0.12.1 docs/manifests
- **WHEN** `TOOL_ADAPTERS`, `docs/verification/adapter-verification-v090.md`, `README.md`, `README_en.md`, `ARCHITECTURE.md`, and release manifests are inspected
- **THEN** `copilot` has `maturity: 'verified'`, total verified adapters equal `10` (`14` community), Section 1F records real-device `GitHub Copilot` `1.8.0` evidence (`0770b444dcb2df43`, `73995d6b57fa63b0`, `quota-overdraft-guard`), and all docs & manifests align to `0.12.1` (`10 verified + 14 community`).

#### Scenario [S2]: CRLF-normalized Level-2 sandbox checksum verification passes line-ending conversions, blocks real tampering, and language protocol covers reasoning summaries
- **WHEN** `scripts/prepare-ide-level2-sandbox.mjs --verify` runs on a sandbox whose managed files and user custom rule were checked out with `\r\n` line endings (Windows `core.autocrlf=true` worktrees)
- **THEN** `--verify` reports `checksumsValid: true` and `userCustomRuleIntact: true`
- **AND** modifying even 1 content character in a managed file or user rule still fails closed with `checksumsValid: false` / `userCustomRuleIntact: false`, while `renderLanguageProtocol('zh-CN')` explicitly guides thinking/reasoning summaries to use Simplified Chinese.

### Invariant: No Unverified Adapter Promotion & Fail-Closed Sandbox Integrity
No adapter without recorded real-device Level-2 evidence (`cursor`, `windsurf`, `lingma`, etc.) may be promoted to `verified`, and CRLF line-ending normalization in `prepare-ide-level2-sandbox.mjs` MUST NEVER weaken tamper detection or symlink containment.
