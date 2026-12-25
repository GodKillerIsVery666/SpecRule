# Security Policy

## Supported Versions

The active `0.13.x` release line receives security and regression patches while public CLI, exit-code, hook, and `specrule/` on-disk contracts remain backward-compatible.

| Version | Supported |
| :--- | :---: |
| `0.13.x` | Yes |
| `< 0.13.0` | No |

## Reporting a Vulnerability

If you discover a security vulnerability in **SpecRule** (such as command injection, path traversal in change IDs or archive merging, or unsafe hook behavior):

1. **Do NOT open a public GitHub issue** with exploit details.
2. Please report it privately via GitHub Security Advisories at:
   https://github.com/GodKillerIsVery666/SpecRule/security/advisories/new
3. Include reproduction steps, Node.js version, OS, and impact details.

We aim to acknowledge reports within 48 hours and release a patch promptly once confirmed.

## Scope & Non-Goals (Security Boundaries)

- **Trust model**: SpecRule protects against accidental drift, unverified AI claims, untrusted command execution (`--trust`), path/symlink escapes, and unreviewed changes to protected paths.
- **Not an AST / control-flow security sandbox**: SpecRule's zero-dependency lexers and regex guardrails (`red-receipt`, `spec-guardrails`) are deterministic engineering guardrails rather than compiler-grade AST or control-flow security analyzers; they do not replace code review, sandboxing, or dedicated SAST/mutation-testing tools.
- **Opt-in L1 `git-guard`**: Client-side Git hooks (including `specrule git-guard`) guard against accidental commits of `.probes/` or conflicting plan directories and can be bypassed locally with `--no-verify`; enforce authoritative checks in CI.
- **Local-only stdio MCP server (`specrule mcp`)**: Operates strictly over local `stdin`/`stdout` with zero network listeners or open ports, anchors every `cwd` inside `--root` or a live registered Git worktree (no symlink/junction escapes), blocks privilege-waiver flags (`--trust`, `--allow-no-red`, `--override-tier`, `--force`), strips dangerous child env vars, and supports `--read-only` to expose only the 5 read-only tools.
