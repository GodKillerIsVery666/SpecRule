# SpecRule GUI IDE Adapter Verification Protocol (Anti-Inflation Standard)

This protocol defines the **mandatory two-level verification bar** required before any GUI IDE adapter (`cursor`, `trae`, `windsurf`, `qoder`, `codebuddy`, `lingma`, `comate`, `cline`, `roo`, `copilot`, etc.) may be promoted from `maturity: 'community'` (`experimental: true`) to `maturity: 'verified'`.

> **Hard Policy**: CLI filesystem tests alone (Level 1) are **necessary but NOT sufficient** to mark a GUI IDE adapter `verified`. Unlike headless CLI agents (such as `claude`, `codex`, `gemini`) that expose deterministic `skills list` / headless execution commands, GUI IDEs load rules, skills, and slash commands inside an Electron/editor runtime. **No GUI IDE adapter may be marked `verified` without recorded Level 2 real-session loading proof.**

---

## Level 1 — CLI & Filesystem Hygiene (Automated / Reproducible, Keeps `community`)

Must pass in an isolated temporary Git repository with pre-existing custom user rules:

1. `specrule init --tools <id> --lang zh-CN --yes` exits `0` and writes all expected tool paths (`skillsDir`, `commandsDir`, `ruleFile` / `instructionFile`).
2. `specrule doctor --json` exits `0` with all SHA-256 sync checks `ok`.
3. `specrule update` exits `0` idempotently without duplicating managed blocks or altering user rules outside SpecRule files.
4. `specrule uninstall` exits `0`, removes all SpecRule-managed skills/commands/rule files, and leaves pre-existing user custom rules byte-for-byte intact.
5. Recorded evidence includes: UTC timestamp, Host OS, installed client version/commit (when present), and exact file counts.

---

## Level 2 — Real GUI Client Loading Proof (REQUIRED for `verified` Promotion)

Must be executed inside a **real installed GUI client** (`Cursor`, `Trae`, `Windsurf`, etc.) opened on a test repository initialized with `specrule init --tools <id>`:

1. **Client & Environment Metadata**: Exact client product & build version (e.g. `Cursor x.y.z`, `Trae CN 1.107.1`, `Windsurf x.y.z`), OS, SpecRule commit SHA.
2. **Rule / Instruction Ingestion Proof**: Reproducible evidence (sanitized chat transcript or IDE rule-inspector screenshot) showing the IDE actually loaded the SpecRule rule file (e.g. `.cursor/rules/specrule.mdc`, `.trae/rules/specrule.md`, `.windsurf/rules/specrule.md`) and followed a verifiable directive (such as responding in the configured language and invoking `specrule new` / Flow Banner on a feature request).
3. **Skills / Slash Commands Discovery Proof**: Evidence that the IDE's slash command / skill picker (when supported by that client) actually discovers SpecRule commands/skills from the generated directories without path or frontmatter errors.
4. **Honest Drift Reporting**: Any discrepancy between SpecRule's generated paths/frontmatter and the real IDE's current behavior MUST be fixed in `src/adapters/` first and re-verified before promotion.

---

## Community Verification Contribution Template

Maintainers and community users running **Cursor**, **Trae**, or **Windsurf** can open a PR appending a sanitized verification record to `docs/verification/adapter-verification-v090.md`:

```markdown
### <Client Name> (`<tool-id>`) — Level 2 Real-Device Verification
- **Date (UTC)**: YYYY-MM-DDTHH:MM:SSZ
- **Host OS**: win32 / darwin / linux
- **Client Version**: <product + version>
- **SpecRule Commit**: <short sha>
- **Level 1 (`init` / `doctor` / `update` / `uninstall`)**: PASS
- **Level 2 (Real IDE Session Proof)**:
  - Rule file loaded: `<path>` (observed behavior: ...)
  - Skills/Commands discovered: `<count>/<expected>`
  - Sanitized transcript / screenshot link: ...
```
