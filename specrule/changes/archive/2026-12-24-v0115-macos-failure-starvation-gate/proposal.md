# Proposal: Fix v0.11.5 Release macOS Runner-Acquisition Failure Expression

## Why
Release #56 (`v0.11.4`) proved that when `macos-latest` fails GitHub hosted-runner acquisition after 15m (`The job was not acquired by Runner of type hosted`, 0 steps, empty `runner_name`), the Jobs API reports `conclusion: "cancelled"` while GitHub Actions evaluates `needs.verify-macos.result` as `'failure'`, skipping `publish` before `macos_gate` can execute.

## What Changes
- Extend `.github/workflows/release.yml` `publish.if` and `macos_gate`'s initial result check to route `needs.verify-macos.result == 'failure'` into the authoritative fail-closed GitHub Jobs API classifier (keeping `job.conclusion === "cancelled" && runner === "" && stepCount === 0 && queuedMs >= 600000` strictly enforced).
- Bump release manifests (`package.json`, `.claude-plugin/{plugin,marketplace}.json`, `.zcode-plugin/plugin.json`, `.qoder-plugin/plugin.json`, `CHANGELOG.md`) to `0.11.5` so the first pure-OIDC publish validates npm Trusted Publishing within the 48-hour window.
