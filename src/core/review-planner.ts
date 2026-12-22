import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BehaviorDomain,
  MergedCommitRecord,
  ReviewTier,
  WorkflowMode
} from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { loadConfig } from './config.js';
import { SpecRuleError } from './errors.js';
import {
  inspectMergedCommits,
  resolveGitProjectContext,
  resolveMergedCommitDirectGaps,
  resolveValidMergedCommits,
  resolveVerifiedBaselineDiffRange,
  toProjectRelPath
} from './git-commits.js';
import { getChangeDir, toPosixPath } from './paths.js';
import {
  detectCommentStyle,
  findMatchingParenEnd,
  stripCommentsAndStrings,
  stripCommentsPreservingLiterals
} from './lexer.js';
import { validateChangeContractDirectives } from './spec-index.js';
import { parseDeltaSpec } from './spec-parser.js';
import { listDeltaSpecCapabilities, readChangeMetadata } from './validator.js';

export type ReviewExecutionMode =
  | 'self-structured'
  | 'in-session-second-pass'
  | 'single-blind-probe-subagent';

export interface ReviewRiskHit {
  file: string;
  level: 'standard' | 'strict';
  reason: string;
}

export interface ReviewBrief {
  changeId: string;
  plan: ReviewPlan;
  maxLines: number;
  totalLines: number;
  truncated: boolean;
  truncatedFiles: string[];
  lines: string[];
  text: string;
}

export interface ReviewPlan {
  changeId: string;
  mode: WorkflowMode;
  computedTier: ReviewTier;
  recommendedExecution: ReviewExecutionMode;
  outputBudgetLines: number;
  riskFloor: ReviewTier;
  sizeFloor: ReviewTier;
  tierReasons: string[];
  productionFiles: string[];
  untrackedProductionFiles: string[];
  changedProductionLines: number;
  scenarioCount: number;
  riskHits: ReviewRiskHit[];
  allChangedFiles: string[];
  untrackedFiles: string[];
  quickScopeWarnings: string[];
  forbiddenQuickPathsHit: string[];
  behaviorDomains: BehaviorDomain[];
  failureClassChecklist: string[];
  noTestRerunDirective: string;
}

const TIER_RANK: Record<ReviewTier, number> = {
  light: 0,
  standard: 1,
  strict: 2
};

export function compareReviewTier(a: ReviewTier, b: ReviewTier): number {
  return TIER_RANK[a] - TIER_RANK[b];
}

export function maxReviewTier(a: ReviewTier, b: ReviewTier): ReviewTier {
  return TIER_RANK[a] >= TIER_RANK[b] ? a : b;
}

const DEFAULT_QUICK_FORBIDDEN_GLOBS = [
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  '.github/workflows/**',
  '**/migrations/**',
  '**/prisma/schema.prisma'
];

const NON_PRODUCTION_PATTERNS: RegExp[] = [
  /(?:^|\/)specrule\//i,
  /(?:^|\/)\.(?:agents|claude|codex|cursor|windsurf|cline|roo|kilocode|trae|zcode|continue|augment|opencode|qoder|codebuddy|lingma|amazonq|gemini|github)\//i,
  /^docs\//i,
  /^(?:dist|build|out|coverage|node_modules)\//i,
  /\.(?:md|mdx|txt|rst)$/i,
  /(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures|[^/]+\.Tests|[^/]+Tests)\//i,
  /\.(?:test|spec)\.[a-z0-9]+$/i,
  /(?:^|\/)(?:test_[^/]+\.[a-z0-9]+|[^/]+_test\.[a-z0-9]+|[^/]+Tests?\.(?:cs|java|kt|cpp|cc|cxx|c|rs|go|py|ts|js))$/,
  /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock)$/i
];

// Hard-strict paths: security, auth, secrets, crypto, schema migrations always require STRICT review
const HARD_STRICT_PATH_REGEX =
  /(?:^|\/)(?:auth|authentication|authorization|oauth|jwt|rbac|acl|permission|permissions|security|crypto|cipher|secret|secrets|credential|credentials|migration|migrations)(?:[./_-]|$)/i;

const HARD_STRICT_PATH_TOKENS = new Set([
  'auth',
  'authentication',
  'authorization',
  'oauth',
  'jwt',
  'rbac',
  'acl',
  'permission',
  'permissions',
  'security',
  'crypto',
  'cipher',
  'secret',
  'secrets',
  'credential',
  'credentials',
  'migration',
  'migrations'
]);

// Soft-strict paths: financial/payment domains stay STANDARD when pure in-memory math,
// and escalate to STRICT only when paired with external I/O, concurrency, auth, secrets, or persistence risk.
const SOFT_STRICT_PATH_REGEX =
  /(?:^|\/)(?:payment|payments|billing|checkout|refund|refunds)(?:[./_-]|$)/i;

const SOFT_STRICT_PATH_TOKENS = new Set([
  'payment',
  'payments',
  'billing',
  'checkout',
  'refund',
  'refunds',
  'token',
  'tokens'
]);

const SOFT_STRICT_CONTENT_REGEX =
  /\b(?:async\s+(?:function|\w+\s*\()|await\s+|Promise\.all|mutex|semaphore|lock|transaction|verifyAuth\w*|authHeader|timingSafeEqual|createHmac|hmac\.(?:new|compare_digest)|jwt\.(?:sign|verify)|process\.env|fetch\s*\(|createClient|redis|prisma|knex|sequelize)\b|from\s+['"]node:(?:fs|net|http|https|child_process)['"]|\bstore\.(?:read|write|save|update|delete)\s*\(|\b(?:CREATE|ALTER|DROP|TRUNCATE)\s+TABLE\b|\b(?:INSERT\s+INTO|DELETE\s+FROM|MERGE\s+INTO)\b|\b(?:queryRaw|\$queryRaw|executeRaw|\$executeRaw|rawQuery|sql\.raw|knex\.raw|sequelize\.query|cursor\.execute|FromSqlRaw|FromSqlInterpolated|JdbcTemplate|createNativeQuery|db\.(?:query|exec|execute|run))\b/i;

const STRICT_CONTENT_REGEX =
  /(?:from\s+['"](?:node:)?child_process['"]|require\s*\(\s*['"](?:node:)?child_process['"]\s*\))|\b(?:spawnSync|execSync|execFileSync)\s*\(|\b(?:createCipheriv|createDecipheriv|createHmac|timingSafeEqual|pbkdf2|scrypt|bcrypt|argon2)\b|\bhmac\.(?:new|compare_digest)\b|\beval\s*\(|jwt\.(?:sign|verify)\b|\b(?:CREATE|ALTER|DROP|TRUNCATE)\s+TABLE\b|\b(?:\$queryRawUnsafe|\$executeRawUnsafe|FromSqlRaw)\b/i;

// Structured SQL DML detection (avoids plain English prose like "Delete the temporary item from cart",
// "Please insert into the slot", "Update settings set by user", and "Please select an option from menu",
// while catching BOTH uppercase SQL and lowercase `select * from <table>` / `select ... from ... where`).
const SQL_DML_STRUCTURED_CASE_SENSITIVE_RE =
  /\bSELECT\b[^;\n]{0,400}\bFROM\s+(?:["'`[\w.$]+|\$\{[^}]+\})/;
const SQL_DML_STRUCTURED_INSENSITIVE_RE =
  /\b(?:select\s+(?:\*|distinct\b|[A-Za-z_][A-Za-z0-9_.]*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_.]*)+)\s+from\s+(?:["'`[\w.$]+|\$\{[^}]+\})|select\s+[^;\n]{1,200}\bfrom\s+(?:["'`[\w.$]+|\$\{[^}]+\})[^;\n]{0,200}\b(?:where|join|group\s+by|order\s+by|limit|having|union|into)\b|insert\s+into\s+(?:["'`[\w.$]+|\$\{[^}]+\})\s*(?:\(|values\b|select\b|default\b|set\b|\$\{)|update\s+(?:"[^"\n]{1,80}"|`[^`\n]{1,80}`|\[[^\]\n]{1,80}\]|[A-Za-z0-9_.$]{1,80}|\$\{[^}]+\})\s+set\s+(?:["'`[\w.$]+|\$\{[^}]+\})\s*=|delete\s+(?:[A-Za-z_][A-Za-z0-9_.*]*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_.*]*)*\s+)?from\s+(?:["'`[\w.$]+|\$\{[^}]+\})(?:\s+(?:where\b|using\b|order\b|limit\b|returning\b|;|$|["'`])|\s+[A-Za-z_][A-Za-z0-9_]*\s+(?:where\b|using\b))|merge\s+into\s+(?:["'`[\w.$]+|\$\{[^}]+\}))/i;

const SQL_STATEMENT_START_RE =
  /^(?:export\s+|default\s+|const\s+|let\s+|var\s+|function\s+|async\s+function\s+|return\s+|def\s+|fn\s+|pub\s+|func\s+|public\s+|private\s+|protected\s+)/;

const AUTH_DECL_PATTERNS: RegExp[] = [
  // JS/TS function declarations (including generics `<T>`)
  /(?:^|[;{}])\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>{};]*>)?\s*\(/gm,
  // JS/TS const/let/var single-param arrow or `= function` (multiline/parenthesized arrows checked with balanced parens below)
  /(?:^|[;{}])\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::(?:[^=;{}\n]|=>)+)?=\s*(?:async\s+)?(?:[A-Za-z_$][A-Za-z0-9_$]*\s*=>|function\b)/gm,
  // Python def
  /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/gm,
  // Rust fn (including pub(crate), async/unsafe, generics/lifetimes `<'a, T>`)
  /(?:^|[;{}])\s*(?:pub(?:\s*\([^)]*\))?\s+)?(?:(?:async|const|unsafe)\s+)*fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>{};]*>)?\s*\(/gm,
  // Go func (including receiver `func (s *Svc) name(` and generics `[T any]`)
  /^\s*func\s+(?:\([^)]+\)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:\[[^\]]*\])?\s*\(/gm
];
// Balanced-paren head matchers for (a) const/let/var arrow fns with inline object/generic/multiline params,
// and (b) TS/Java/C# class methods with inline object/generic/multiline params & return types.
const AUTH_ARROW_HEAD_RE =
  /(?:^|[;{}])\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::(?:[^=;{}\n]|=>)+)?=\s*(?:async\s+)?(?:<[^>{};]*>\s*)?\(/gm;
const AUTH_METHOD_HEAD_RE =
  /(?:^|[;{}])\s*(?:(?:public|private|protected|internal|static|final|async|override|virtual|abstract|synchronized|readonly)\s+)*(?:(?:[A-Za-z_][A-Za-z0-9_.<>,[\]? ]*?)\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>{};]*>)?\s*\(/gm;
const CONTROL_FLOW_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'with', 'synchronized', 'return', 'typeof', 'delete',
  'await', 'else', 'new', 'do', 'try', 'finally', 'case', 'default', 'throw', 'sizeof', 'lock'
]);
const AUTH_DECL_NAME_RE =
  /^(?:(?:check|verify|assert|enforce|require|validate)[_-]?(?:permission|permissions|role|roles|tenant|access|rbac|acl|auth|authorization|ownership|policy)\w*|(?:authorize|authorise)(?:[A-Z_]\w*)?)$/i;
const AUTH_UI_SUFFIX_RE =
  /(?:Button|Modal|Banner|Dialog|Icon|Badge|Form|View|Page|Component|Label|Text|Link|Card|Style|Theme)$/i;
const AUTH_TENANT_CONTEXT_RE =
  /\b(?:tenantId|tenant_id|FORBIDDEN_TENANT|ownerId|owner_id|organizationId|orgId|org_id|workspaceId|accountId)\b/;
const AUTH_SECURITY_IDENT_RE =
  /\b(?:tenantId|tenant_id|FORBIDDEN_TENANT|FORBIDDEN|UNAUTHORIZED|rbac|acl|isAdmin|ownerId|owner_id|permission|permissions|role|roles|principal|claims|bearer|sessionId)\b/;
const AUTH_ERROR_CODE_RE = /\b(?:FORBIDDEN_TENANT|UNAUTHORIZED)\b/;

function detectAuthDeclarationRisk(
  text: string,
  relPath = ''
): { hasAuthDecl: boolean; hasTenantContext: boolean; hasAuthSecurityContext: boolean } {
  const style = relPath ? detectCommentStyle(relPath) : 'c-family';
  const isRust = /\.rs$/i.test(relPath);
  const commentsStripped = stripCommentsPreservingLiterals(text.replace(/\r\n/g, '\n'), style);
  const codeOnly = stripCommentsAndStrings(text, style, isRust);

  const hasTenantContext =
    AUTH_TENANT_CONTEXT_RE.test(codeOnly) || /\bFORBIDDEN_TENANT\b/.test(commentsStripped);
  const hasAuthSecurityContext =
    hasTenantContext ||
    AUTH_SECURITY_IDENT_RE.test(codeOnly) ||
    AUTH_ERROR_CODE_RE.test(commentsStripped);

  const acceptsName = (name: string): boolean => {
    if (!name || CONTROL_FLOW_KEYWORDS.has(name) || !AUTH_DECL_NAME_RE.test(name)) return false;
    if (AUTH_UI_SUFFIX_RE.test(name) && !hasAuthSecurityContext) return false;
    return true;
  };

  let hasAuthDecl = false;
  for (const pat of AUTH_DECL_PATTERNS) {
    pat.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pat.exec(codeOnly)) !== null) {
      if (acceptsName(m[1] || '')) {
        hasAuthDecl = true;
        break;
      }
    }
    if (hasAuthDecl) break;
  }

  // Balanced-paren arrow function check (`const authorizeOrder = (u: { id: string }, tenantId): boolean => ...`)
  if (!hasAuthDecl) {
    AUTH_ARROW_HEAD_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = AUTH_ARROW_HEAD_RE.exec(codeOnly)) !== null) {
      if (!acceptsName(m[1] || '')) continue;
      const openParenIdx = m.index + m[0].length - 1;
      const afterParenIdx = findMatchingParenEnd(codeOnly, openParenIdx);
      const after = codeOnly.slice(afterParenIdx, afterParenIdx + 120);
      if (/^\s*(?::[^=>{};\n]+)?=>/.test(after)) {
        hasAuthDecl = true;
        break;
      }
    }
  }

  // Balanced-paren class method check (`authorizeOrder(\n  user: { id: string },\n  tenantId: string\n): boolean {`)
  if (!hasAuthDecl) {
    AUTH_METHOD_HEAD_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = AUTH_METHOD_HEAD_RE.exec(codeOnly)) !== null) {
      if (!acceptsName(m[1] || '')) continue;
      const openParenIdx = m.index + m[0].length - 1;
      const afterParenIdx = findMatchingParenEnd(codeOnly, openParenIdx);
      const after = codeOnly.slice(afterParenIdx, afterParenIdx + 160);
      if (/^\s*(?::\s*[^;{}\n]+)?(?:throws\s+[^{;]+)?\{/.test(after)) {
        hasAuthDecl = true;
        break;
      }
    }
  }

  return { hasAuthDecl, hasTenantContext, hasAuthSecurityContext };
}

const SQL_INTERPOLATION_REGEX =
  /\$\{[^}]+\}|\+\s*[A-Za-z_$][\w$.]*|[A-Za-z_$][\w$.]*\s*\+\s*['"`]|%(?:\([^)\n]{1,40}\))?[sdrif]\b|\.format\s*\(|fmt\.Sprintf\s*\(|String\.format\s*\(|\bf['"]{1,3}/;

const SQL_WINDOW_LINES = 8;

function hasLinearSqlRisk(
  text: string,
  relPath = ''
): { hasDml: boolean; hasInterpolatedDml: boolean } {
  const style = relPath ? detectCommentStyle(relPath) : 'c-family';
  const stripped = stripCommentsPreservingLiterals(text.replace(/\r\n/g, '\n'), style);
  const lines = stripped.split('\n');
  let hasDml = false;
  for (let i = 0; i < lines.length; i++) {
    const end = Math.min(lines.length, i + SQL_WINDOW_LINES);
    const parts: string[] = [];
    for (let j = i; j < end; j++) {
      const seg = (lines[j] ?? '').trim().slice(0, 512);
      if (!seg) continue;
      // Do not stitch unrelated consecutive statements across statement boundaries
      if (j > i && SQL_STATEMENT_START_RE.test(seg)) break;
      parts.push(seg);
      if (seg.endsWith(';')) break;
    }
    if (parts.length === 0) continue;
    const window = parts.join(' ');
    if (
      SQL_DML_STRUCTURED_CASE_SENSITIVE_RE.test(window) ||
      SQL_DML_STRUCTURED_INSENSITIVE_RE.test(window)
    ) {
      hasDml = true;
      if (SQL_INTERPOLATION_REGEX.test(window)) {
        return { hasDml: true, hasInterpolatedDml: true };
      }
    }
  }
  return { hasDml, hasInterpolatedDml: false };
}

const STANDARD_PATH_REGEX =
  /(?:^|\/)(?:ledger|wallet|currency|money|price|pricing|decimal|tax|prorate|exchange|discount|coupon|invoice|settlement|workflow|state[-_]?machine|lock|mutex|queue|store|storage|parser|protocol)(?:[./_-]|$)/i;

const STANDARD_PATH_TOKENS = new Set([
  'ledger',
  'wallet',
  'currency',
  'money',
  'price',
  'pricing',
  'decimal',
  'tax',
  'prorate',
  'exchange',
  'discount',
  'coupon',
  'invoice',
  'settlement',
  'workflow',
  'lock',
  'mutex',
  'queue',
  'store',
  'storage',
  'parser',
  'protocol'
]);

function extractPathRiskTokens(rawPath: string): Set<string> {
  const tokens = new Set<string>();
  const norm = rawPath.replace(/\\/g, '/');
  for (const rawSeg of norm.split(/[^A-Za-z0-9]+/)) {
    if (!rawSeg) continue;
    // Keep OAuth / OAuth2 intact before acronym-aware CamelCase splitting
    const protectedSeg = rawSeg.replace(/OAuth(\d*)(?=$|[A-Z])/g, ' Oauth ');
    const parts = protectedSeg
      .replace(/([a-z0-9])([A-Z][a-z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/([a-z0-9])([A-Z]+(?=$|\s|\d))/g, '$1 $2')
      .split(/\s+/);
    for (const part of parts) {
      if (!part) continue;
      // ASCII-only lowercasing to avoid locale-dependent dotted-I surprises
      const lower = part.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
      tokens.add(lower);
      // Strip trailing digits ONLY for known security acronym forms (OAuth2, JWT2, RBAC2, ACL2)
      if (/^(?:oauth|jwt|rbac|acl)\d+$/.test(lower)) {
        tokens.add(lower.replace(/\d+$/, ''));
      }
    }
  }
  return tokens;
}

function hasAnyRiskToken(tokens: Set<string>, dict: Set<string>): boolean {
  for (const t of tokens) {
    if (dict.has(t)) return true;
  }
  return false;
}

function isHardStrictPath(relPosixPath: string): boolean {
  const clean = relPosixPath.replace(/\\/g, '/');
  return HARD_STRICT_PATH_REGEX.test(clean) || hasAnyRiskToken(extractPathRiskTokens(clean), HARD_STRICT_PATH_TOKENS);
}

function isSoftStrictPath(relPosixPath: string): boolean {
  const clean = relPosixPath.replace(/\\/g, '/');
  if (/\.(?:css|scss|sass|less)$/i.test(clean)) return false;
  return SOFT_STRICT_PATH_REGEX.test(clean) || hasAnyRiskToken(extractPathRiskTokens(clean), SOFT_STRICT_PATH_TOKENS);
}

function isStandardRiskPath(relPosixPath: string): boolean {
  const clean = relPosixPath.replace(/\\/g, '/');
  return STANDARD_PATH_REGEX.test(clean) || hasAnyRiskToken(extractPathRiskTokens(clean), STANDARD_PATH_TOKENS);
}

const STANDARD_CONTENT_REGEX =
  /\b(?:Math\.round|toFixed|Intl\.NumberFormat|currency|exchangeRate|idempoten\w*|transaction)\b/i;

const PARSING_BOUNDARY_PATH_REGEX =
  /(?:^|\/)(?:csv|tsv|ini|toml|yaml|yml|json|xml|url|uri|regex|lexer|token|tokenizer|codec|decode|decoder|encode|encoder|parse|parser|format|formatter|normalize|validator|validate|template|cron|semver)(?:[./_-]|$)/i;

const PARSING_BOUNDARY_CONTENT_REGEX =
  /\b(?:delimiter|separator|unescape|escapeQuote|parseCsv|stringifyCsv|JSON\.parse)\b|\\r\\n|\\uFEFF|\.(?:split|matchAll)\(/i;

const NUMERIC_DOMAIN_REGEX =
  /\b(?:currency|money|price|tax|discount|round|decimal|cents|rate|prorate|banker|Math\.round|toFixed|MAX_SAFE_INTEGER)\b/i;

const CONCURRENCY_DOMAIN_REGEX =
  /\b(?:lock|mutex|queue|semaphore|idempoten\w*|transaction|Promise\.all|atomic|rollback|refund|payment|store)\b/i;

const DOMAIN_FAILURE_CLASSES: Record<BehaviorDomain, string[]> = {
  'parsing-boundary': [
    'empty input & single trailing newline (LF vs CRLF)',
    'quoted delimiters, escaped quotes (""), embedded newlines, and trailing empty fields',
    'unclosed quotes & trailing garbage after closing quote',
    'invalid/illegal delimiter or control characters (empty, multi-char, quote ", \\n, \\r)',
    'UTF-8 BOM (\\uFEFF) and leading/trailing whitespace handling'
  ],
  numeric: [
    'zero, -0, negative numbers, and empty/zero-amount inputs',
    'NaN, Infinity, non-integer, and MAX_SAFE_INTEGER boundary inputs',
    'midpoint rounding semantics (half-up vs banker round-half-to-even)',
    'zero-decimal currencies (JPY/KRW) vs 2-decimal currencies & integer minor units'
  ],
  auth: [
    'missing, malformed, expired, or forged credentials/tokens',
    'cross-tenant / IDOR resource access attempts',
    'secret, token, and PCI PAN redaction in logs and error messages'
  ],
  concurrency: [
    'N-way parallel calls racing against balance/refund/quota cap',
    'idempotency retry (same key + same payload) vs conflict (same key + different payload)',
    'mid-write crash / persistence failure atomicity and safe retry'
  ]
};

export function detectBehaviorDomains(
  productionFiles: string[],
  addedTextByFile: Map<string, string>
): { behaviorDomains: BehaviorDomain[]; failureClassChecklist: string[] } {
  const domains = new Set<BehaviorDomain>();
  for (const rel of productionFiles) {
    const added = addedTextByFile.get(rel) ?? '';
    if (PARSING_BOUNDARY_PATH_REGEX.test(rel) || (added && PARSING_BOUNDARY_CONTENT_REGEX.test(added))) {
      domains.add('parsing-boundary');
    }
    if (NUMERIC_DOMAIN_REGEX.test(rel) || (added && NUMERIC_DOMAIN_REGEX.test(added))) {
      domains.add('numeric');
    }
    if (isHardStrictPath(rel) && !/(?:^|\/)migrations?(?:[./_-]|$)/i.test(rel.replace(/\\/g, '/'))) {
      domains.add('auth');
    } else if (added && /\b(?:timingSafeEqual|createHmac|verifyAuth|jwt\.verify|UNAUTHORIZED|FORBIDDEN)\b/i.test(added)) {
      domains.add('auth');
    }
    if (CONCURRENCY_DOMAIN_REGEX.test(rel) || (added && CONCURRENCY_DOMAIN_REGEX.test(added))) {
      domains.add('concurrency');
    }
  }
  const behaviorDomains = Array.from(domains);
  const checklist: string[] = [];
  for (const d of behaviorDomains) {
    for (const item of DOMAIN_FAILURE_CLASSES[d]) {
      checklist.push(`[${d}] ${item}`);
    }
  }
  return { behaviorDomains, failureClassChecklist: checklist };
}

export function matchesSimpleGlob(relPosixPath: string, pattern: string): boolean {
  const normalizedPath = relPosixPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const normalizedPattern = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalizedPattern) return false;

  // Convert glob syntax (** / * / ?) into a safe anchored RegExp
  let regexStr = '^';
  for (let i = 0; i < normalizedPattern.length; i++) {
    const ch = normalizedPattern[i]!;
    if (ch === '*') {
      if (normalizedPattern[i + 1] === '*') {
        if (normalizedPattern[i + 2] === '/') {
          regexStr += '(?:.*/)?';
          i += 2;
        } else {
          regexStr += '.*';
          i += 1;
        }
      } else {
        regexStr += '[^/]*';
      }
    } else if (ch === '?') {
      regexStr += '[^/]';
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      regexStr += `\\${ch}`;
    } else {
      regexStr += ch;
    }
  }
  regexStr += '$';
  return new RegExp(regexStr, 'i').test(normalizedPath);
}

export function isProductionSourcePath(relPosixPath: string): boolean {
  const clean = relPosixPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean) return false;
  return !NON_PRODUCTION_PATTERNS.some((re) => re.test(clean));
}

export function isTestSourcePath(relPosixPath: string): boolean {
  const clean = relPosixPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean || /(?:^|\/)specrule\//i.test(clean)) return false;
  if (/(?:^|\/)(?:obj|target|__pycache__|\.pytest_cache|node_modules)\//i.test(clean)) return false;
  if (/(?:^|\/)bin\/(?:Debug|Release)\//i.test(clean)) return false;
  if (/\.(?:csproj|fsproj|vbproj|sln|props|targets|dll|exe|pdb|so|dylib|a|lib|o|class|jar|war|pyc|pyo|dgspec)$/i.test(clean)) return false;
  if (/(?:^|\/)(?:CMakeLists\.txt|Makefile|pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|Cargo\.(?:toml|lock))$/i.test(clean)) return false;
  return (
    /(?:^|\/)(?:tests?|__tests__|[^/]+\.Tests|[^/]+Tests)\//i.test(clean) ||
    /\.(?:test|spec)\.[a-z0-9]+$/i.test(clean) ||
    /(?:^|\/)(?:test_[^/]+\.[a-z0-9]+|[^/]+_test\.[a-z0-9]+)$/i.test(clean) ||
    /(?:^|\/)[^/]+Tests?\.(?:cs|java|kt|cpp|cc|cxx|c|rs|go|py|ts|js)$/.test(clean)
  );
}

export function hasStrictRiskSignal(
  relPosixPath: string,
  addedText: string,
  customRiskGlobs: string[] = []
): boolean {
  const clean = relPosixPath.replace(/\\/g, '/');
  if (customRiskGlobs.some((g) => matchesSimpleGlob(clean, g))) return true;
  if (isHardStrictPath(clean)) return true;
  const sqlRisk = addedText
    ? hasLinearSqlRisk(addedText, clean)
    : { hasDml: false, hasInterpolatedDml: false };
  if (addedText && (STRICT_CONTENT_REGEX.test(addedText) || sqlRisk.hasInterpolatedDml)) {
    return true;
  }
  const authDecl = addedText
    ? detectAuthDeclarationRisk(addedText, clean)
    : { hasAuthDecl: false, hasTenantContext: false, hasAuthSecurityContext: false };
  if (authDecl.hasAuthDecl && (sqlRisk.hasDml || authDecl.hasTenantContext)) {
    return true;
  }
  if (
    isSoftStrictPath(clean) &&
    addedText &&
    (SOFT_STRICT_CONTENT_REGEX.test(addedText) || sqlRisk.hasDml)
  ) {
    return true;
  }
  return false;
}

function countFileLines(absPath: string): number {
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size === 0) return 0;
    if (stat.size > 2 * 1024 * 1024) return 500; // cap very large generated files
    const text = fs.readFileSync(absPath, 'utf8');
    return text.split(/\r?\n/).length;
  } catch {
    return 0;
  }
}

function parseAddedLinesFromUnifiedDiff(
  raw: string,
  target: Map<string, string>,
  relPrefix = ''
): void {
  let currentFile: string | null = null;
  let inHeader = false;
  let bucket: string[] = [];
  const flush = () => {
    if (currentFile && bucket.length > 0) {
      const prev = target.get(currentFile);
      target.set(currentFile, prev ? `${prev}\n${bucket.join('\n')}` : bucket.join('\n'));
    }
    bucket = [];
  };

  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      flush();
      currentFile = null;
      inHeader = true;
    } else if (inHeader && line.startsWith('+++ b/')) {
      flush();
      const rawPosix = toPosixPath(line.slice(6).replace(/\t$/, '').trim());
      currentFile = toProjectRelPath(rawPosix, relPrefix) ?? rawPosix;
    } else if (inHeader && line.startsWith('+++ /dev/null')) {
      flush();
      currentFile = null;
    } else if (line.startsWith('@@ ')) {
      inHeader = false;
    } else if (!inHeader && currentFile && line.startsWith('+')) {
      bucket.push(line.slice(1));
    }
  }
  flush();
}

function readAddedDiffLinesByFile(
  projectRoot: string,
  hasHead: boolean,
  validMergedCommits: readonly MergedCommitRecord[],
  relPrefix = '',
  baselineDiffArgs: string[] | null = null,
  extraDirectDiffRanges: string[][] = []
): Map<string, string> {
  const addedByFile = new Map<string, string>();
  const argSets: string[][] = hasHead
    ? [['-c', 'core.quotepath=false', 'diff', '-U0', 'HEAD']]
    : [
        ['-c', 'core.quotepath=false', 'diff', '-U0'],
        ['-c', 'core.quotepath=false', 'diff', '--cached', '-U0']
      ];
  if (validMergedCommits.length > 0) {
    for (const mc of validMergedCommits) {
      argSets.push(['-c', 'core.quotepath=false', 'diff', '-U0', `${mc.baseSha}..${mc.mergeSha}`]);
    }
    for (const rng of extraDirectDiffRanges) {
      argSets.push(['-c', 'core.quotepath=false', 'diff', '-U0', ...rng]);
    }
  } else if (baselineDiffArgs) {
    argSets.push(['-c', 'core.quotepath=false', 'diff', '-U0', ...baselineDiffArgs]);
  }
  for (const args of argSets) {
    try {
      const raw = execFileSync('git', args, {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 10 * 1024 * 1024
      });
      parseAddedLinesFromUnifiedDiff(raw, addedByFile, relPrefix);
    } catch {
      // Non-git or empty diff
    }
  }
  return addedByFile;
}

interface WorkspaceDiffSnapshot {
  trackedChangedLines: Map<string, number>;
  untrackedFiles: string[];
  untrackedAbsPathByRel: Map<string, string>;
  addedTextByFile: Map<string, string>;
  gitCtx?: ReturnType<typeof resolveGitProjectContext>;
  baseline?: ReturnType<typeof resolveVerifiedBaselineDiffRange>;
}

function parseNumstatZIntoMap(
  raw: string,
  trackedChangedLines: Map<string, number>,
  relPrefix = ''
): void {
  for (const record of raw.split('\0')) {
    if (!record) continue;
    const t1 = record.indexOf('\t');
    if (t1 === -1) continue;
    const t2 = record.indexOf('\t', t1 + 1);
    if (t2 === -1) continue;
    const addedStr = record.slice(0, t1);
    const deletedStr = record.slice(t1 + 1, t2);
    const filePart = record.slice(t2 + 1);
    if (!filePart) continue;
    const added = addedStr === '-' ? 0 : Number(addedStr) || 0;
    const deleted = deletedStr === '-' ? 0 : Number(deletedStr) || 0;
    const rawPosix = toPosixPath(filePart);
    const relPosix = toProjectRelPath(rawPosix, relPrefix) ?? rawPosix;
    trackedChangedLines.set(relPosix, (trackedChangedLines.get(relPosix) ?? 0) + added + deleted);
  }
}

function inspectWorkspaceChanges(
  projectRoot: string,
  options: {
    changeId?: string;
    baseSha?: string;
    baseTree?: string;
    mergedCommits?: readonly MergedCommitRecord[];
  } = {}
): WorkspaceDiffSnapshot {
  const trackedChangedLines = new Map<string, number>();
  const untrackedFiles: string[] = [];
  const untrackedAbsPathByRel = new Map<string, string>();

  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit) {
    return {
      trackedChangedLines,
      untrackedFiles,
      untrackedAbsPathByRel,
      addedTextByFile: new Map()
    };
  }
  const hasHead = gitCtx.hasHead;

  const hasMergedCommits = Boolean(options.mergedCommits && options.mergedCommits.length > 0);
  const baseline = resolveVerifiedBaselineDiffRange(projectRoot, options.changeId, {
    baseSha: options.baseSha,
    baseTree: options.baseTree,
    hasMergedCommits,
    gitCtx
  });
  const mergedInfo = inspectMergedCommits(projectRoot, options.mergedCommits);
  const validMergedCommits = mergedInfo.valid;
  const directGaps = resolveMergedCommitDirectGaps(projectRoot, baseline, validMergedCommits);
  const directBoundaryRanges: string[][] = [
    ...(directGaps.preMergeDiffArgs ? [directGaps.preMergeDiffArgs] : []),
    ...(directGaps.postMergeDiffArgs ? [directGaps.postMergeDiffArgs] : [])
  ];

  // 1. Tracked modifications (unstaged + staged against HEAD, or unstaged if unborn HEAD)
  //    plus exact recorded worktree merge commit pairs (`baseSha..mergeSha`).
  //    Always pass `--no-renames -z` so renamed & non-ASCII paths emit exact literal paths.
  try {
    const numstatArgs = hasHead
      ? ['-c', 'core.quotepath=false', 'diff', '--numstat', '--no-renames', '-z', 'HEAD']
      : ['-c', 'core.quotepath=false', 'diff', '--numstat', '--no-renames', '-z'];
    const numstatRaw = execFileSync('git', numstatArgs, {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 10 * 1024 * 1024
    });
    parseNumstatZIntoMap(numstatRaw, trackedChangedLines, gitCtx.relPrefix);

    // If unborn HEAD, also include staged files via --cached
    if (!hasHead) {
      const cachedRaw = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '--cached', '--numstat', '--no-renames', '-z'],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 10 * 1024 * 1024
        }
      );
      parseNumstatZIntoMap(cachedRaw, trackedChangedLines, gitCtx.relPrefix);
    }
  } catch {
    // Ignore git diff failure
  }

  if (validMergedCommits.length > 0) {
    for (const mc of validMergedCommits) {
      try {
        const mergedNumstat = execFileSync(
          'git',
          [
            '-c',
            'core.quotepath=false',
            'diff',
            '--numstat',
            '--no-renames',
            '-z',
            `${mc.baseSha}..${mc.mergeSha}`
          ],
          {
            cwd: projectRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            maxBuffer: 10 * 1024 * 1024
          }
        );
        parseNumstatZIntoMap(mergedNumstat, trackedChangedLines, gitCtx.relPrefix);
      } catch {
        // Isolated per-commit catch so one failed diff never drops subsequent merged commits
      }
    }
    for (const rng of directBoundaryRanges) {
      try {
        const directNumstat = execFileSync(
          'git',
          [
            '-c',
            'core.quotepath=false',
            'diff',
            '--numstat',
            '--no-renames',
            '-z',
            ...rng
          ],
          {
            cwd: projectRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            maxBuffer: 10 * 1024 * 1024
          }
        );
        parseNumstatZIntoMap(directNumstat, trackedChangedLines, gitCtx.relPrefix);
      } catch {
        // Ignore
      }
    }
  } else if (baseline.diffArgs) {
    try {
      const baseNumstat = execFileSync(
        'git',
        [
          '-c',
          'core.quotepath=false',
          'diff',
          '--numstat',
          '--no-renames',
          '-z',
          ...baseline.diffArgs
        ],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 10 * 1024 * 1024
        }
      );
      parseNumstatZIntoMap(baseNumstat, trackedChangedLines, gitCtx.relPrefix);
    } catch {
      // Handled via verified baseline check above
    }
  }

  // Shallow-clone fail-closed fallback: preserve recorded merge-time file snapshots when Git objects are missing
  for (const rawFallback of mergedInfo.shallowFallbackFiles) {
    const fallbackRel = toProjectRelPath(rawFallback, gitCtx.relPrefix) ?? rawFallback;
    if (!trackedChangedLines.has(fallbackRel)) {
      trackedChangedLines.set(fallbackRel, 1);
    }
  }

  // 2. Untracked files across the full Git repository (`cwd: gitCtx.repoRoot`) so newly created
  //    high-risk files in sibling packages NEVER evade auditing, while subproject paths are
  //    normalized exactly once via `toProjectRelPath` (never double-stripped).
  try {
    const untrackedRaw = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z'],
      {
        cwd: gitCtx.repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 10 * 1024 * 1024
      }
    );
    const untrackedSet = new Set<string>();
    for (const rawRel of untrackedRaw.split('\0').filter(Boolean)) {
      const rawPosix = toPosixPath(rawRel);
      if (/(?:^|\/)specrule\//i.test(rawPosix)) continue;
      const displayRel = toProjectRelPath(rawPosix, gitCtx.relPrefix) ?? rawPosix;
      if (!untrackedSet.has(displayRel)) {
        untrackedSet.add(displayRel);
        untrackedFiles.push(displayRel);
        untrackedAbsPathByRel.set(displayRel, path.join(gitCtx.repoRoot, ...rawPosix.split('/')));
      }
    }
  } catch {
    // Ignore
  }

  const skipTrackedDiff =
    trackedChangedLines.size === 0 && validMergedCommits.length === 0 && !baseline.diffArgs && directBoundaryRanges.length === 0;
  const addedTextByFile = skipTrackedDiff
    ? new Map<string, string>()
    : readAddedDiffLinesByFile(projectRoot, hasHead, validMergedCommits, gitCtx.relPrefix, baseline.diffArgs, directBoundaryRanges);
  // Inspect interleaved direct commits strictly between consecutive slices ONLY for hard strict
  // content hazards (eval/child_process/crypto/interpolated SQL) so benign unrelated teammate
  // commits stay isolated while interleaved decoy attacks injecting hazardous patterns cannot hide!
  for (const gapRng of directGaps.interleavedGapRanges) {
    try {
      const gapRaw = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '-U0', ...gapRng],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 10 * 1024 * 1024
        }
      );
      const gapAdded = new Map<string, string>();
      parseAddedLinesFromUnifiedDiff(gapRaw, gapAdded, gitCtx.relPrefix);
      for (const [gapFile, gapText] of gapAdded.entries()) {
        if (!isProductionSourcePath(gapFile)) continue;
        const sqlRisk = hasLinearSqlRisk(gapText, gapFile);
        if (STRICT_CONTENT_REGEX.test(gapText) || sqlRisk.hasInterpolatedDml) {
          const prevText = addedTextByFile.get(gapFile);
          addedTextByFile.set(gapFile, prevText ? `${prevText}\n${gapText}` : gapText);
          const lineCount = gapText.split('\n').filter(Boolean).length || 1;
          trackedChangedLines.set(gapFile, (trackedChangedLines.get(gapFile) ?? 0) + lineCount);
        }
      }
    } catch {
      // Ignore unreachable gap range
    }
  }
  for (const rel of untrackedFiles) {
    if (!isProductionSourcePath(rel)) continue;
    const abs = untrackedAbsPathByRel.get(rel) ?? path.join(projectRoot, ...rel.split('/'));
    try {
      const stat = fs.statSync(abs);
      if (stat.isFile() && stat.size <= 256 * 1024) {
        addedTextByFile.set(rel, fs.readFileSync(abs, 'utf8'));
      }
    } catch {
      // Ignore unreadable file
    }
  }

  return {
    trackedChangedLines,
    untrackedFiles: untrackedFiles.sort(),
    untrackedAbsPathByRel,
    addedTextByFile,
    gitCtx,
    baseline
  };
}

function countChangeScenarios(changeDir: string): number {
  let count = 0;
  for (const cap of listDeltaSpecCapabilities(changeDir)) {
    const specPath = path.join(changeDir, 'specs', cap, 'spec.md');
    if (!fs.existsSync(specPath)) continue;
    const parsed = parseDeltaSpec(fs.readFileSync(specPath, 'utf8'));
    for (const req of [...parsed.added, ...parsed.modified]) {
      count += req.scenarios.length;
    }
  }
  return count;
}

/**
 * Deterministically computes the SpecRule Review Plan (tier, file scope including untracked files,
 * risk hits, output budget, and execution mode) for a change.
 */
function computeReviewPlanWithPaths(
  projectRoot: string,
  changeId: string
): { plan: ReviewPlan; untrackedAbsPathByRel: Map<string, string>; gitCtx?: ReturnType<typeof resolveGitProjectContext>; baseline?: ReturnType<typeof resolveVerifiedBaselineDiffRange>; hasTrackedDiff: boolean } {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const meta = readChangeMetadata(changeDir, changeId);
  const snapshot = inspectWorkspaceChanges(projectRoot, {
    changeId,
    baseSha: meta.baseSha,
    baseTree: meta.baseTree,
    mergedCommits: meta.mergedCommits
  });
  const scenarioCount = countChangeScenarios(changeDir);

  const allChangedSet = new Set<string>([
    ...snapshot.trackedChangedLines.keys(),
    ...snapshot.untrackedFiles
  ]);
  const allChangedFiles = Array.from(allChangedSet).sort();

  const productionFiles: string[] = [];
  const untrackedProductionFiles: string[] = [];
  let changedProductionLines = 0;

  const untrackedSet = new Set(snapshot.untrackedFiles);
  for (const rel of allChangedFiles) {
    if (!isProductionSourcePath(rel)) continue;
    productionFiles.push(rel);
    if (untrackedSet.has(rel)) {
      untrackedProductionFiles.push(rel);
      const abs = snapshot.untrackedAbsPathByRel.get(rel) ?? path.join(projectRoot, ...rel.split('/'));
      changedProductionLines += countFileLines(abs);
    } else {
      changedProductionLines += snapshot.trackedChangedLines.get(rel) ?? 0;
    }
  }

  // Evaluate riskFloor
  let riskFloor: ReviewTier = 'light';
  const riskHits: ReviewRiskHit[] = [];
  const customRiskGlobs = config.workflow.riskGlobs ?? [];

  for (const rel of productionFiles) {
    const customHit = customRiskGlobs.find((g) => matchesSimpleGlob(rel, g));
    if (customHit) {
      riskFloor = maxReviewTier(riskFloor, 'strict');
      riskHits.push({
        file: rel,
        level: 'strict',
        reason: `matches configured workflow.riskGlobs ("${customHit}")`
      });
      continue;
    }

    if (isHardStrictPath(rel)) {
      riskFloor = maxReviewTier(riskFloor, 'strict');
      riskHits.push({
        file: rel,
        level: 'strict',
        reason: 'high-risk security/auth/migration path'
      });
      continue;
    }

    const addedText = snapshot.addedTextByFile.get(rel) ?? '';
    const sqlRisk = addedText
      ? hasLinearSqlRisk(addedText, rel)
      : { hasDml: false, hasInterpolatedDml: false };
    if (addedText && (STRICT_CONTENT_REGEX.test(addedText) || sqlRisk.hasInterpolatedDml)) {
      riskFloor = maxReviewTier(riskFloor, 'strict');
      riskHits.push({
        file: rel,
        level: 'strict',
        reason: sqlRisk.hasInterpolatedDml
          ? 'high-risk interpolated/concatenated SQL query in diff'
          : 'high-risk execution/crypto/schema pattern in diff'
      });
      continue;
    }

    const authDecl = addedText
      ? detectAuthDeclarationRisk(addedText, rel)
      : { hasAuthDecl: false, hasTenantContext: false, hasAuthSecurityContext: false };

    // Auth/access-control declaration paired with SQL or tenant isolation ALWAYS escalates to STRICT,
    // including inside soft-strict paths (prevents purity escape downgrade on `src/billing/guard.ts`!)
    if (authDecl.hasAuthDecl && (sqlRisk.hasDml || authDecl.hasTenantContext)) {
      riskFloor = maxReviewTier(riskFloor, 'strict');
      riskHits.push({
        file: rel,
        level: 'strict',
        reason:
          'auth/access-control declaration paired with SQL or tenant isolation in diff (AUTH_SQL_OR_TENANT)'
      });
      continue;
    }

    if (isSoftStrictPath(rel)) {
      if (addedText && (SOFT_STRICT_CONTENT_REGEX.test(addedText) || sqlRisk.hasDml)) {
        riskFloor = maxReviewTier(riskFloor, 'strict');
        riskHits.push({
          file: rel,
          level: 'strict',
          reason: 'payment/billing path paired with async I/O, auth, concurrency, SQL, or persistence risk'
        });
      } else {
        riskFloor = maxReviewTier(riskFloor, 'standard');
        riskHits.push({
          file: rel,
          level: 'standard',
          reason: 'pure in-memory financial/billing calculation (purity escape -> standard)'
        });
      }
      continue;
    }

    if (authDecl.hasAuthDecl && authDecl.hasAuthSecurityContext) {
      riskFloor = maxReviewTier(riskFloor, 'standard');
      riskHits.push({
        file: rel,
        level: 'standard',
        reason: 'auth/access-control declaration in diff (AUTH_DECLARATION)'
      });
      continue;
    }

    if (sqlRisk.hasDml) {
      riskFloor = maxReviewTier(riskFloor, 'standard');
      riskHits.push({
        file: rel,
        level: 'standard',
        reason: 'structured SQL DML query in diff (SQL_DML)'
      });
      continue;
    }

    if (isStandardRiskPath(rel)) {
      riskFloor = maxReviewTier(riskFloor, 'standard');
      riskHits.push({
        file: rel,
        level: 'standard',
        reason: 'domain-sensitive path (currency/rounding/workflow/parser/store)'
      });
    } else if (addedText && STANDARD_CONTENT_REGEX.test(addedText)) {
      riskFloor = maxReviewTier(riskFloor, 'standard');
      riskHits.push({
        file: rel,
        level: 'standard',
        reason: 'numeric rounding/currency/transaction semantics in diff'
      });
    }
  }

  // Evaluate sizeFloor (v0.5.1: size alone caps at standard; never forces strict blind subagent without risk signals!)
  let sizeFloor: ReviewTier = 'light';
  const tierReasons: string[] = [];

  if (changedProductionLines > 150 || productionFiles.length > 3) {
    sizeFloor = 'standard';
    if (changedProductionLines > 150) {
      tierReasons.push(`production diff size ${changedProductionLines} lines (> 150)`);
    }
    if (productionFiles.length > 3) {
      tierReasons.push(`${productionFiles.length} production files changed (> 3)`);
    }
  } else {
    tierReasons.push(
      `localized scope (${productionFiles.length} prod file(s), ${changedProductionLines} line(s), ${scenarioCount} scenario(s))`
    );
  }

  for (const hit of riskHits) {
    tierReasons.push(`${hit.file}: ${hit.reason}`);
  }

  // Quick-mode scope locks
  const quickForbiddenGlobs =
    config.workflow.quickForbiddenPaths && config.workflow.quickForbiddenPaths.length > 0
      ? config.workflow.quickForbiddenPaths
      : DEFAULT_QUICK_FORBIDDEN_GLOBS;

  const forbiddenQuickPathsHit =
    meta.mode === 'quick'
      ? allChangedFiles.filter((rel) =>
          quickForbiddenGlobs.some((glob) => matchesSimpleGlob(rel, glob))
        )
      : [];

  const quickScopeWarnings: string[] = [];
  if (meta.mode === 'quick') {
    if (riskFloor !== 'light') {
      quickScopeWarnings.push(
        `QUICK_RISK_EXCEEDED: quick change touches ${riskFloor}-risk domain (${riskHits.map((h) => h.file).join(', ')}). Review tier automatically escalated to "${riskFloor}"; consider upgrading via \`specrule mode ${changeId} full\`.`
      );
    }
    if (changedProductionLines > 150 || productionFiles.length > 3) {
      quickScopeWarnings.push(
        `QUICK_SCOPE_EXCEEDED: ${productionFiles.length} prod file(s) / ${changedProductionLines} line(s) exceed quick-mode guideline (<=3 files, <=150 lines). Consider upgrading via \`specrule mode ${changeId} full\`.`
      );
    }
    if (forbiddenQuickPathsHit.length > 0) {
      quickScopeWarnings.push(
        `QUICK_FORBIDDEN_PATH: sensitive file(s) touched (${forbiddenQuickPathsHit.join(', ')}). Review tier escalated to at least "standard"; consider upgrading via \`specrule mode ${changeId} full\`.`
      );
    }
  }

  const rawComputed = maxReviewTier(riskFloor, sizeFloor);
  // Quick mode NEVER bypasses riskFloor (e.g. auth/payment/currency); forbidden paths escalate to >= standard
  const computedTier: ReviewTier =
    meta.mode === 'quick'
      ? forbiddenQuickPathsHit.length === 0
        ? riskFloor
        : maxReviewTier(rawComputed, 'standard')
      : rawComputed;

  const recommendedExecution: ReviewExecutionMode =
    computedTier === 'strict'
      ? 'single-blind-probe-subagent'
      : computedTier === 'standard'
        ? 'in-session-second-pass'
        : 'self-structured';

  const outputBudgetLines =
    computedTier === 'strict' ? 80 : computedTier === 'standard' ? 60 : 40;

  const noTestRerunDirective =
    computedTier === 'strict'
      ? 'Blind subagent MUST NOT read design.md, run git commands, or re-run existing test suites; inspect .review-brief.md + truncated files and write EXACTLY 1 probe file in specrule/changes/<id>/.probes/ (2-4 cases, <=12 assertions, <=150 lines, <=60s, no prod edits).'
      : 'Do NOT run git diff/log or re-run the test suite; perform Stage 1 + adversarial SECOND-PASS directly from .review-brief.md, evidence.md, and any truncated files.';

  const { behaviorDomains, failureClassChecklist } = detectBehaviorDomains(
    productionFiles,
    snapshot.addedTextByFile
  );

  const plan: ReviewPlan = {
    changeId,
    mode: meta.mode,
    computedTier,
    recommendedExecution,
    outputBudgetLines,
    riskFloor,
    sizeFloor,
    tierReasons,
    productionFiles,
    untrackedProductionFiles,
    changedProductionLines,
    scenarioCount,
    riskHits,
    allChangedFiles,
    untrackedFiles: snapshot.untrackedFiles,
    quickScopeWarnings,
    forbiddenQuickPathsHit,
    behaviorDomains,
    failureClassChecklist,
    noTestRerunDirective
  };
  return { plan, untrackedAbsPathByRel: snapshot.untrackedAbsPathByRel, gitCtx: snapshot.gitCtx, baseline: snapshot.baseline, hasTrackedDiff: snapshot.trackedChangedLines.size > 0 };
}

export function computeReviewPlan(projectRoot: string, changeId: string): ReviewPlan {
  return computeReviewPlanWithPaths(projectRoot, changeId).plan;
}

interface ProductionFileDiff {
  file: string;
  lines: string[];
}

function collectGitDiffSummary(
  projectRoot: string,
  options: {
    changeId?: string;
    baseSha?: string;
    baseTree?: string;
    mergedCommits?: readonly MergedCommitRecord[];
    gitCtx?: ReturnType<typeof resolveGitProjectContext>;
    baseline?: ReturnType<typeof resolveVerifiedBaselineDiffRange>;
    hasTrackedDiff?: boolean;
  } = {}
): {
  statLines: string[];
  prodDiffs: ProductionFileDiff[];
} {
  const statLines: string[] = [];
  const prodDiffs: ProductionFileDiff[] = [];

  const gitCtx = options.gitCtx ?? resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit || options.hasTrackedDiff === false) return { statLines, prodDiffs };
  const hasHead = gitCtx.hasHead;

  const hasMergedCommits = Boolean(options.mergedCommits && options.mergedCommits.length > 0);
  const baseline = options.baseline ?? resolveVerifiedBaselineDiffRange(projectRoot, options.changeId, {
    baseSha: options.baseSha, baseTree: options.baseTree, hasMergedCommits, gitCtx
  });
  const validMergedCommits = resolveValidMergedCommits(projectRoot, options.mergedCommits);
  const directGaps = resolveMergedCommitDirectGaps(projectRoot, baseline, validMergedCommits);
  const directBoundaryRanges: string[][] = [
    ...(directGaps.preMergeDiffArgs ? [directGaps.preMergeDiffArgs] : []),
    ...(directGaps.postMergeDiffArgs ? [directGaps.postMergeDiffArgs] : [])
  ];

  // Build zero-truncation Tracked Diff Stat strictly from `git diff --numstat --no-renames --no-ext-diff --no-textconv -z`
  // so ultra-deep Monorepo `specrule/` paths are ALWAYS filtered cleanly without ever excluding user `docs/spec.md`.
  // Note: `--no-renames` represents renames as delete + add entries for unambiguous literal path reporting.
  const MAX_RENDERED_STAT_FILES = 40;
  const pushNumstatZLines = (raw: string, prefixTag = '') => {
    const rows: Array<{ displayPath: string; added: number; deleted: number; binary: boolean }> = [];
    for (const record of raw.split('\0')) {
      if (!record) continue;
      const t1 = record.indexOf('\t');
      if (t1 === -1) continue;
      const t2 = record.indexOf('\t', t1 + 1);
      if (t2 === -1) continue;
      const addedStr = record.slice(0, t1);
      const deletedStr = record.slice(t1 + 1, t2);
      const filePart = record.slice(t2 + 1);
      if (!filePart) continue;
      const rawPosix = toPosixPath(filePart).replace(/\\/g, '/');
      if (/(?:^|\/)specrule\//i.test(rawPosix)) continue;
      const displayPath = toProjectRelPath(rawPosix, gitCtx.relPrefix) ?? rawPosix;
      const binary = addedStr === '-' && deletedStr === '-';
      rows.push({
        displayPath,
        added: binary ? 0 : Number(addedStr) || 0,
        deleted: binary ? 0 : Number(deletedStr) || 0,
        binary
      });
    }
    if (rows.length === 0) return;
    const tagPrefix = prefixTag ? `${prefixTag} ` : '';
    let totalAdded = 0;
    let totalDeleted = 0;
    for (const r of rows) {
      totalAdded += r.added;
      totalDeleted += r.deleted;
    }
    const visible = rows.slice(0, MAX_RENDERED_STAT_FILES);
    for (const r of visible) {
      const delta = r.binary ? 'Bin' : `+${r.added} -${r.deleted}`;
      statLines.push(`${tagPrefix}${r.displayPath} | ${delta}`);
    }
    if (rows.length > MAX_RENDERED_STAT_FILES) {
      statLines.push(`${tagPrefix}... (+${rows.length - MAX_RENDERED_STAT_FILES} more file(s))`);
    }
    statLines.push(
      `${tagPrefix}${rows.length} file(s) changed, +${totalAdded} -${totalDeleted}`
    );
  };

  try {
    const statArgs = hasHead
      ? ['-c', 'core.quotepath=false', 'diff', '--numstat', '--no-renames', '--no-ext-diff', '--no-textconv', '-z', 'HEAD']
      : ['-c', 'core.quotepath=false', 'diff', '--numstat', '--no-renames', '--no-ext-diff', '--no-textconv', '-z'];
    const rawStat = execFileSync('git', statArgs, {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 5 * 1024 * 1024
    });
    pushNumstatZLines(rawStat);
    if (!hasHead) {
      const cachedStat = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '--cached', '--numstat', '--no-renames', '--no-ext-diff', '--no-textconv', '-z'],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 5 * 1024 * 1024
        }
      );
      pushNumstatZLines(cachedStat, '[staged]');
    }
    if (validMergedCommits.length > 0) {
      for (const mc of validMergedCommits) {
        const mergedStat = execFileSync(
          'git',
          [
            '-c',
            'core.quotepath=false',
            'diff',
            '--numstat',
            '--no-renames',
            '--no-ext-diff',
            '--no-textconv',
            '-z',
            `${mc.baseSha}..${mc.mergeSha}`
          ],
          {
            cwd: projectRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            maxBuffer: 5 * 1024 * 1024
          }
        );
        const tag = mc.slice ? `[merged:${mc.slice}]` : '[merged]';
        pushNumstatZLines(mergedStat, tag);
      }
      for (const rng of directBoundaryRanges) {
        const postStat = execFileSync(
          'git',
          [
            '-c',
            'core.quotepath=false',
            'diff',
            '--numstat',
            '--no-renames',
            '--no-ext-diff',
            '--no-textconv',
            '-z',
            ...rng
          ],
          {
            cwd: projectRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            maxBuffer: 5 * 1024 * 1024
          }
        );
        pushNumstatZLines(postStat, '[committed]');
      }
    } else if (baseline.diffArgs) {
      const baseStat = execFileSync(
        'git',
        [
          '-c',
          'core.quotepath=false',
          'diff',
          '--numstat',
          '--no-renames',
          '--no-ext-diff',
          '--no-textconv',
          '-z',
          ...baseline.diffArgs
        ],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 5 * 1024 * 1024
        }
      );
      pushNumstatZLines(baseStat, '[committed]');
    }
  } catch {
    // Ignore git diff stat error
  }

  try {
    const diffArgSets: string[][] = hasHead
      ? [['-c', 'core.quotepath=false', 'diff', '-U3', 'HEAD']]
      : [
          ['-c', 'core.quotepath=false', 'diff', '-U3'],
          ['-c', 'core.quotepath=false', 'diff', '--cached', '-U3']
        ];
    if (validMergedCommits.length > 0) {
      for (const mc of validMergedCommits) {
        diffArgSets.push(['-c', 'core.quotepath=false', 'diff', '-U3', `${mc.baseSha}..${mc.mergeSha}`]);
      }
      for (const rng of directBoundaryRanges) {
        diffArgSets.push(['-c', 'core.quotepath=false', 'diff', '-U3', ...rng]);
      }
    } else if (baseline.diffArgs) {
      diffArgSets.push(['-c', 'core.quotepath=false', 'diff', '-U3', ...baseline.diffArgs]);
    }

    const diffMap = new Map<string, string[]>();

    for (const diffArgs of diffArgSets) {
      const rawDiff = execFileSync('git', diffArgs, {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 10 * 1024 * 1024
      });

      let currentFile: string | null = null;
      let capturing = false;
      let inHeader = false;

      for (const line of rawDiff.split(/\r?\n/)) {
        if (line.startsWith('diff --git ')) {
          currentFile = null;
          capturing = false;
          inHeader = true;
        } else if (inHeader && line.startsWith('+++ b/')) {
          const rawCandidate = toPosixPath(line.slice(6).replace(/\t$/, '').trim());
          const candidate = toProjectRelPath(rawCandidate, gitCtx.relPrefix) ?? rawCandidate;
          if (isProductionSourcePath(candidate)) {
            currentFile = candidate;
            capturing = true;
            if (!diffMap.has(currentFile)) {
              diffMap.set(currentFile, []);
            }
          } else {
            currentFile = null;
            capturing = false;
          }
        } else if (inHeader && line.startsWith('+++ /dev/null')) {
          currentFile = null;
          capturing = false;
        } else if (line.startsWith('@@ ')) {
          inHeader = false;
          if (capturing && currentFile) {
            diffMap.get(currentFile)!.push(line);
          }
        } else if (!inHeader && capturing && currentFile) {
          if (line.startsWith('+') || line.startsWith('-') || line.startsWith(' ')) {
            diffMap.get(currentFile)!.push(line);
          }
        }
      }
    }

    for (const [file, lines] of diffMap.entries()) {
      if (lines.length > 0) {
        prodDiffs.push({ file, lines });
      }
    }
  } catch {
    // Ignore git diff error
  }

  return { statLines, prodDiffs };
}

function collectDeltaSpecOutline(changeDir: string): string[] {
  const outline: string[] = [];
  for (const cap of listDeltaSpecCapabilities(changeDir)) {
    const specPath = path.join(changeDir, 'specs', cap, 'spec.md');
    if (!fs.existsSync(specPath)) continue;
    const parsed = parseDeltaSpec(fs.readFileSync(specPath, 'utf8'));
    outline.push(`  [${cap}]`);
    for (const req of parsed.added) {
      const scNames = req.scenarios.map((s) => s.name).join('; ');
      outline.push(`    + ADDED: ${req.name} (${req.scenarios.length} scenario(s)${scNames ? `: ${scNames}` : ''})`);
    }
    for (const req of parsed.modified) {
      const scNames = req.scenarios.map((s) => s.name).join('; ');
      outline.push(`    ~ MODIFIED: ${req.name} (${req.scenarios.length} scenario(s)${scNames ? `: ${scNames}` : ''})`);
    }
    for (const req of parsed.removed) {
      outline.push(`    - REMOVED: ${req.name}`);
    }
    for (const ren of parsed.renamed) {
      outline.push(`    > RENAMED: ${ren.from} -> ${ren.to}`);
    }
  }
  return outline;
}

export interface BuildReviewBriefOptions {
  extraContextLines?: string[];
  pythonHasPytestOverride?: boolean;
}

let cachedPytestAvailable: boolean | null = null;

export function isHostPytestAvailable(): boolean {
  if (cachedPytestAvailable !== null) return cachedPytestAvailable;
  const bins = process.platform === 'win32' ? ['python', 'python3', 'py'] : ['python3', 'python'];
  for (const bin of bins) {
    try {
      const res = spawnSync(bin, ['-m', 'pytest', '--version'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 4_000
      });
      if (!res.error && res.status === 0) {
        cachedPytestAvailable = true;
        return true;
      }
    } catch {
      // Try next python binary
    }
  }
  cachedPytestAvailable = false;
  return false;
}

export const PYTHON_NO_PYTEST_PROBE_HINT =
  'Python Probe Note: pytest not installed on host; write unittest.TestCase subclasses in .probes/__sr_probe_*.py (bare def test_* functions fail unittest discovery with exit 5).';

/**
 * Builds a bounded single-packet review brief (`<= maxLines`, default 250) combining the
 * deterministic review plan, delta spec outline, untracked files with line counts, tracked
 * diff stats, and inline `-U3` production diffs / short untracked production files (prioritizing
 * production code and explicitly listing any truncated files as MUST read directly).
 */
export function buildReviewBrief(
  projectRoot: string,
  changeId: string,
  maxLines = 250,
  extraContextOrOptions: string[] | BuildReviewBriefOptions = []
): ReviewBrief {
  const extraContextLines = Array.isArray(extraContextOrOptions)
    ? extraContextOrOptions
    : (extraContextOrOptions.extraContextLines ?? []);
  const pythonHasPytestOverride = Array.isArray(extraContextOrOptions)
    ? undefined
    : extraContextOrOptions.pythonHasPytestOverride;
  const limit = Math.max(20, maxLines);
  const { plan, untrackedAbsPathByRel, gitCtx, baseline, hasTrackedDiff } = computeReviewPlanWithPaths(projectRoot, changeId);
  const changeDir = getChangeDir(projectRoot, changeId);
  const meta = readChangeMetadata(changeDir, changeId);
  const { statLines, prodDiffs } = collectGitDiffSummary(projectRoot, {
    changeId, baseSha: meta.baseSha, baseTree: meta.baseTree, mergedCommits: meta.mergedCommits, gitCtx, baseline, hasTrackedDiff
  });
  const deltaOutline = collectDeltaSpecOutline(changeDir);
  const truncatedFilesSet = new Set<string>();

  const autoSignalLines: string[] = [...extraContextLines];
  if (meta.escalatedFromQuick) {
    autoSignalLines.push(
      `Escalated from quick -> full${meta.escalatedFromQuickAt ? ` (${meta.escalatedFromQuickAt})` : ''}`
    );
  }
  if (meta.redEvidence?.allowNoRedReason?.trim()) {
    const alreadyHasWaiverLine = autoSignalLines.some((l) => /WAIVED/i.test(l));
    if (!alreadyHasWaiverLine) {
      autoSignalLines.push(
        `TDD RED Receipt: WAIVED (${meta.redEvidence.allowNoRedReason.trim()})`
      );
    }
  }
  try {
    const audited = validateChangeContractDirectives(projectRoot, changeId);
    for (const m of audited.migrations) {
      autoSignalLines.push(
        `Contract Migration [${m.capability}]: ${m.from} -> ${m.to} (${m.oldBaselineCount} -> ${m.newTestCount} test(s)${m.hasRemovedRequirements ? ', REMOVED authorized' : ', MODIFIED count preserved'})`
      );
    }
    for (const r of audited.retirements) {
      autoSignalLines.push(
        `Contract Retirement [${r.capability}]: ${r.file} (was ${r.oldBaselineCount} test(s); reason: ${r.reason})`
      );
    }
  } catch {
    // Non-fatal in review brief
  }

  const hasPythonProd = plan.productionFiles.some((f) => f.toLowerCase().endsWith('.py'));
  if (hasPythonProd) {
    const hasPytest =
      pythonHasPytestOverride !== undefined ? pythonHasPytestOverride : isHostPytestAvailable();
    if (!hasPytest) {
      autoSignalLines.push(PYTHON_NO_PYTEST_PROBE_HINT);
    }
  }

  const rawLines: string[] = [
    `=== SpecRule Review Brief — ${changeId} ===`,
    `Tier: ${plan.computedTier.toUpperCase()} | Mode: ${plan.mode} | Execution: ${plan.recommendedExecution} | Output Budget: <=${plan.outputBudgetLines} lines`,
    `Floors: risk=${plan.riskFloor} | size=${plan.sizeFloor} (${plan.productionFiles.length} prod file(s), ${plan.changedProductionLines} line(s), ${plan.scenarioCount} scenario(s))`
  ];

  if (plan.tierReasons.length > 0) {
    rawLines.push('Tier Reasons:');
    for (const r of plan.tierReasons) {
      rawLines.push(`  - ${r}`);
    }
  }

  for (const w of plan.quickScopeWarnings) {
    rawLines.push(`! ${w}`);
  }

  if (plan.failureClassChecklist.length > 0) {
    rawLines.push(`Required Failure-Class Checks (${plan.behaviorDomains.join(', ')}):`);
    for (const fc of plan.failureClassChecklist.slice(0, 8)) {
      rawLines.push(`  - ${fc}`);
    }
  }

  if (autoSignalLines.length > 0) {
    rawLines.push('Quality & Living-Spec Signals:');
    for (const cl of autoSignalLines.slice(0, 22)) {
      rawLines.push(`  ${cl}`);
    }
  }

  if (deltaOutline.length > 0) {
    rawLines.push('Delta Spec Outline:');
    rawLines.push(...deltaOutline);
  }

  if (plan.untrackedFiles.length > 0) {
    rawLines.push('Untracked Files (NOT in git diff — MUST inspect directly):');
    for (const rel of plan.untrackedFiles) {
      const abs = untrackedAbsPathByRel.get(rel) ?? path.join(projectRoot, ...rel.split('/'));
      const lineCount = countFileLines(abs);
      const tag = isProductionSourcePath(rel) ? 'prod' : 'non-prod';
      rawLines.push(`  - ${rel} (${lineCount} lines, ${tag})`);
    }
  }

  if (statLines.length > 0) {
    rawLines.push('Tracked Diff Stat:');
    for (const s of statLines) {
      rawLines.push(`  ${s}`);
    }
  }

  // Reserve room for inline production diffs & short untracked production files within budget
  const reserveFooterLines = 4;
  const maxPerTrackedFile = 80;
  const maxPerUntrackedFile = 60;

  if (prodDiffs.length > 0) {
    rawLines.push('Production Diff (-U3 inline):');
    for (const entry of prodDiffs) {
      const remaining = limit - rawLines.length - reserveFooterLines;
      if (remaining < 4) {
        truncatedFilesSet.add(entry.file);
        rawLines.push(`  [${entry.file}] (omitted due to line budget — MUST read directly)`);
        continue;
      }
      rawLines.push(`  [${entry.file}]`);
      const allowed = Math.min(maxPerTrackedFile, Math.max(0, remaining - 2));
      if (entry.lines.length <= allowed) {
        for (const dl of entry.lines) {
          rawLines.push(`    ${dl}`);
        }
      } else {
        truncatedFilesSet.add(entry.file);
        for (const dl of entry.lines.slice(0, allowed)) {
          rawLines.push(`    ${dl}`);
        }
        rawLines.push(
          `    ... (${entry.lines.length - allowed} more diff lines truncated — MUST read ${entry.file} directly)`
        );
      }
    }
  }

  if (plan.untrackedProductionFiles.length > 0) {
    rawLines.push('Untracked Production Files (inline preview):');
    for (const rel of plan.untrackedProductionFiles) {
      const abs = untrackedAbsPathByRel.get(rel) ?? path.join(projectRoot, ...rel.split('/'));
      let contentLines: string[] = [];
      try {
        contentLines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
      } catch {
        truncatedFilesSet.add(rel);
        rawLines.push(`  [${rel}] (unreadable — MUST read directly)`);
        continue;
      }
      const remaining = limit - rawLines.length - reserveFooterLines;
      if (remaining < 4) {
        truncatedFilesSet.add(rel);
        rawLines.push(`  [${rel}] (${contentLines.length} lines omitted — MUST read directly)`);
        continue;
      }
      rawLines.push(`  [${rel}] (${contentLines.length} lines)`);
      const allowed = Math.min(maxPerUntrackedFile, Math.max(0, remaining - 2));
      if (contentLines.length <= allowed) {
        for (let i = 0; i < contentLines.length; i++) {
          rawLines.push(`    L${i + 1}: ${contentLines[i]}`);
        }
      } else {
        truncatedFilesSet.add(rel);
        for (let i = 0; i < allowed; i++) {
          rawLines.push(`    L${i + 1}: ${contentLines[i]}`);
        }
        rawLines.push(
          `    ... (${contentLines.length - allowed} more lines truncated — MUST read ${rel} directly)`
        );
      }
    }
  }

  const truncatedFiles = Array.from(truncatedFilesSet).sort();
  if (truncatedFiles.length > 0) {
    rawLines.push(
      `Truncated/Omitted Files (MUST read directly in 1 parallel batch): ${truncatedFiles.join(', ')}`
    );
  }
  rawLines.push(`Rule: ${plan.noTestRerunDirective}`);

  const totalLines = rawLines.length;
  const budgetOverflow = totalLines > limit;
  const boundedLines = budgetOverflow
    ? [
        ...rawLines.slice(0, limit - 1),
        `... [truncated: showing ${limit - 1}/${totalLines} lines; MUST read listed files directly]`
      ]
    : rawLines;

  return {
    changeId,
    plan,
    maxLines: limit,
    totalLines,
    truncated: budgetOverflow || truncatedFiles.length > 0,
    truncatedFiles,
    lines: boundedLines,
    text: boundedLines.join('\n')
  };
}

export const REVIEW_BRIEF_FILE = '.review-brief.md';

/**
 * Generates and atomically writes `specrule/changes/<changeId>/.review-brief.md`
 * (excluded from workspace codeFingerprint & artifactsFingerprint) so reviewers
 * and blind subagents can read it directly without burning an extra CLI round-trip.
 */
export function writeReviewBriefFile(
  projectRoot: string,
  changeId: string,
  options: { maxLines?: number; extraContextLines?: string[] } = {}
): { brief: ReviewBrief; briefPath: string } {
  const brief = buildReviewBrief(
    projectRoot,
    changeId,
    options.maxLines ?? 250,
    options.extraContextLines ?? []
  );
  const briefPath = path.join(getChangeDir(projectRoot, changeId), REVIEW_BRIEF_FILE);
  writeFileAtomically(briefPath, `${brief.text}\n`);
  return { brief, briefPath };
}
