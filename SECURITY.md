# Security Policy

## Supported Versions

Starting with **`v0.8.0`**, SpecRule follows a permanent **`0.n.x` rolling-milestone cadence**: the active `0.11.x` line receives security and regression patches while public CLI, exit-code, hook, and `specrule/` on-disk contracts stay backward-compatible.

| Version | Supported |
| :--- | :---: |
| `0.11.x` | Yes |
| `< 0.11.0` | No |

## Reporting a Vulnerability

If you discover a security vulnerability in **SpecRule** (such as command injection, path traversal in change IDs or archive merging, or unsafe hook behavior):

1. **Do NOT open a public GitHub issue** with exploit details.
2. Please report it privately via GitHub Security Advisories at:
   https://github.com/GodKillerIsVery666/SpecRule/security/advisories/new
3. Include reproduction steps, Node.js version, OS, and impact details.

We aim to acknowledge reports within 48 hours and release a patch promptly once confirmed.
