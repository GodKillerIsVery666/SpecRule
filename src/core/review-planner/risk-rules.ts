import type { BehaviorDomain } from '../../types.js';
import {
  detectCommentStyle,
  detectLexOptions,
  findMatchingParenEnd,
  stripCommentsAndStrings,
  stripCommentsPreservingLiterals,
  stripCommentsPreservingLiteralsChecked
} from '../lexer.js';
import { PROBE_FILE_REGEX, PROBE_RECEIPT_FILE } from '../probe-runner/types.js';

/**
 * Strips pure code comments before risk-pattern matching while preserving all string,
 * template, raw-string, and SQL literals verbatim. Fails closed (returns normalized raw text)
 * if a truncated diff hunk contains an unclosed block comment, stray block-close, or unclosed literal.
 */
export function stripCommentsForRiskScan(text: string, relPath = ''): string {
  if (!text) return '';
  const normalized = text.replace(/\r\n/g, '\n');
  const lex = relPath ? detectLexOptions(relPath) : { style: 'c-family' as const, isRust: false };
  const res = stripCommentsPreservingLiteralsChecked(normalized, lex.style, lex);
  return res.safe ? res.text : normalized;
}

export const DEFAULT_QUICK_FORBIDDEN_GLOBS = [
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

export const NON_PRODUCTION_PATTERNS: RegExp[] = [
  /(?:^|\/)specrule\//i,
  /(?:^|\/)\.(?:agents|claude|codex|cursor|windsurf|cline|roo|kilocode|trae|zcode|continue|augment|opencode|qoder|codebuddy|lingma|amazonq|gemini|github|husky)\//i,
  /^docs\//i,
  /^(?:dist|build|out|coverage|node_modules|obj|target)\//i,
  /(?:^|\/)(?:__pycache__|\.pytest_cache)\//i,
  /(?:^|\/)obj\/(?:Debug|Release)\//i,
  /(?:^|\/)target\/(?:debug|release|classes|test-classes|generated-sources|generated-test-sources|surefire-reports|failsafe-reports)\//i,
  /\.(?:pyc|pyo|class|o|obj|pdb)$/i,
  /\.(?:md|mdx|txt|rst)$/i,
  /(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures|[^/]+\.Tests|[^/]+Tests)\//i,
  /\.(?:test|spec)\.[a-z0-9]+$/i,
  /(?:^|\/)(?:test_[^/]+\.[a-z0-9]+|[^/]+_test\.[a-z0-9]+|[^/]+Tests?\.(?:cs|java|kt|cpp|cc|cxx|c|rs|go|py|ts|js))$/,
  /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock)$/i
];

// Hard-strict paths: security, auth, secrets, crypto, schema migrations always require STRICT review
export const HARD_STRICT_PATH_REGEX =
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
export const SOFT_STRICT_PATH_REGEX =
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

export const SOFT_STRICT_CONTENT_REGEX =
  /\b(?:async\s+(?:function|\w+\s*\()|await\s+|Promise\.all|mutex|semaphore|lock|transaction|verifyAuth\w*|authHeader|timingSafeEqual|createHmac|hmac\.(?:new|compare_digest)|jwt\.(?:sign|verify)|process\.env|fetch\s*\(|createClient|redis|prisma|knex|sequelize|std::fs|tokio::fs|sqlite3|psycopg2?|pymysql|mysql2|better-sqlite3|Files\.write|File\.(?:WriteAllText|ReadAllText|Open|Create|Delete))\b|(?:from\s+|(?:require|import)\s*\(\s*)['"](?:node:)?(?:fs(?:\/promises)?|net|http|https|child_process)['"]|\bfs\.(?:promises\.)?(?:writeFile|appendFile|readFile|open|unlink|rm|rename|mkdir)(?:Sync)?\s*\(|\bstore\.(?:read|write|save|update|delete)\s*\(|\b(?:CREATE|ALTER|DROP|TRUNCATE)\s+TABLE\b|\b(?:INSERT\s+INTO|DELETE\s+FROM|MERGE\s+INTO)\b|\b(?:queryRaw|\$queryRaw|executeRaw|\$executeRaw|rawQuery|sql\.raw|knex\.raw|sequelize\.query|cursor\.execute|FromSqlRaw|FromSqlInterpolated|JdbcTemplate|createNativeQuery|db\.(?:query|exec|execute|run))\b/i;

export const STRICT_CONTENT_REGEX =
  /(?:from\s+['"](?:node:)?child_process['"]|(?:require|import)\s*\(\s*['"](?:node:)?child_process['"]\s*\))|\b(?:spawnSync|execSync|execFileSync)\s*\(|\b(?:createCipheriv|createDecipheriv|createHmac|timingSafeEqual|pbkdf2|scrypt|bcrypt|argon2)\b|\bhmac\.(?:new|compare_digest)\b|\beval\s*\(|jwt\.(?:sign|verify)\b|\b(?:CREATE|ALTER|DROP|TRUNCATE)\s+TABLE\b|\b(?:\$queryRawUnsafe|\$executeRawUnsafe|FromSqlRaw)\b/i;

// Case-sensitive narrow native socket listeners & Rust cryptographic primitives (zero CRUD/lowercase `.listen()` noise)
export const STRICT_NATIVE_CONTENT_REGEX =
  /\b(?:TcpListener\s*::\s*bind|UdpSocket\s*::\s*bind|net\.Listen(?:Packet|TCP|UDP|Unix)?|tls\.Listen|TlsAcceptor|SslContext|subtle\s*::\s*ConstantTimeEq|ring\s*::\s*hmac)\b|\bhmac\s*::/;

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

export function detectAuthDeclarationRisk(
  text: string,
  relPath = ''
): { hasAuthDecl: boolean; hasTenantContext: boolean; hasAuthSecurityContext: boolean } {
  const normalized = text.replace(/\r\n/g, '\n');
  const lex = relPath ? detectLexOptions(relPath) : { style: 'c-family' as const, isRust: false };
  const checked = stripCommentsPreservingLiteralsChecked(normalized, lex.style, lex);
  const commentsStripped = checked.safe ? checked.text : normalized;
  const codeOnly = checked.safe
    ? stripCommentsAndStrings(normalized, lex.style, lex.isRust, lex)
    : normalized;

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
  /\$\{[^}]+\}|\+\s*[A-Za-z_$][\w$.]*|[A-Za-z_$][\w$.]*\s*\+\s*['"`]|%(?:\([^)\n]{1,40}\))?[sdrif]\b|\.format\s*\(|\bformat!\s*\(|fmt\.Sprintf\s*\(|String\.format\s*\(|\bf['"]{1,3}|(?:^|[\s(=,\[{:+?;]|\b(?:return|throw))(?:\$+@?|@\$+)"/;

const SQL_WINDOW_LINES = 8;

export function hasLinearSqlRisk(
  text: string,
  relPath = ''
): { hasDml: boolean; hasInterpolatedDml: boolean } {
  const stripped = stripCommentsForRiskScan(text, relPath);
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

export function isHardStrictPath(relPosixPath: string): boolean {
  const clean = relPosixPath.replace(/\\/g, '/');
  return HARD_STRICT_PATH_REGEX.test(clean) || hasAnyRiskToken(extractPathRiskTokens(clean), HARD_STRICT_PATH_TOKENS);
}

export function isSoftStrictPath(relPosixPath: string): boolean {
  const clean = relPosixPath.replace(/\\/g, '/');
  if (/\.(?:css|scss|sass|less)$/i.test(clean)) return false;
  return SOFT_STRICT_PATH_REGEX.test(clean) || hasAnyRiskToken(extractPathRiskTokens(clean), SOFT_STRICT_PATH_TOKENS);
}

export function isStandardRiskPath(relPosixPath: string): boolean {
  const clean = relPosixPath.replace(/\\/g, '/');
  return STANDARD_PATH_REGEX.test(clean) || hasAnyRiskToken(extractPathRiskTokens(clean), STANDARD_PATH_TOKENS);
}

export const STANDARD_CONTENT_REGEX =
  /\b(?:Math\.round|toFixed|Intl\.NumberFormat|currency|exchangeRate|idempoten\w*|transaction)\b/i;

const PARSING_BOUNDARY_PATH_REGEX =
  /(?:^|\/)(?:csv|tsv|ini|toml|yaml|yml|xml|lexer|token|tokenizer|codec|decode|decoder|encode|encoder|parse|parser|cron|semver)(?:[./_-]|$)/i;

const PARSING_BOUNDARY_CONTENT_REGEX =
  /\b(?:parseCsv|stringifyCsv|csvParse|tsvParse|rfc4180|escapeQuote|unescapeQuote|quotedField|csvDelimiter)\b|\\uFEFF/i;

const NUMERIC_DOMAIN_PATH_REGEX =
  /(?:^|\/)(?:currency|money|price|pricing|tax|discount|billing|invoice|ledger|prorate|exchange[-_]?rate)(?:[./_-]|$)/i;

const NUMERIC_DOMAIN_CONTENT_REGEX =
  /\b(?:currency|cents|minorUnits?|prorate|banker|half[-_ ]?even|exchange[_ ]?rate|Math\.round|toFixed|Intl\.NumberFormat|MAX_SAFE_INTEGER)\b/i;

const CONCURRENCY_DOMAIN_PATH_REGEX =
  /(?:^|\/)(?:lock|mutex|queue|semaphore|idempoten\w*|transaction|refund|payment|billing|wallet|ledger)(?:[./_-]|$)/i;

const CONCURRENCY_DOMAIN_CONTENT_REGEX =
  /\b(?:Mutex|RwLock|Semaphore|Atomic(?:Bool|Usize|Isize|U\d+|I\d+)|compare_exchange|tokio::sync|thread::spawn|Promise\.all|idempotencyKey|idempotent|rollback|BEGIN\s+TRANSACTION)\b/;

export const DOMAIN_FAILURE_CLASSES: Record<BehaviorDomain, string[]> = {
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
    if (isStylesheetAssetPath(rel)) continue;
    const rawAdded = addedTextByFile.get(rel) ?? '';
    const added = rawAdded ? stripCommentsForRiskScan(rawAdded, rel) : '';
    if (PARSING_BOUNDARY_PATH_REGEX.test(rel) || (added && PARSING_BOUNDARY_CONTENT_REGEX.test(added))) {
      domains.add('parsing-boundary');
    }
    if (NUMERIC_DOMAIN_PATH_REGEX.test(rel) || (added && NUMERIC_DOMAIN_CONTENT_REGEX.test(added))) {
      domains.add('numeric');
    }
    if (isHardStrictPath(rel) && !/(?:^|\/)migrations?(?:[./_-]|$)/i.test(rel.replace(/\\/g, '/'))) {
      domains.add('auth');
    } else if (added && /\b(?:timingSafeEqual|createHmac|verifyAuth|jwt\.verify|UNAUTHORIZED|FORBIDDEN)\b/i.test(added)) {
      domains.add('auth');
    }
    if (CONCURRENCY_DOMAIN_PATH_REGEX.test(rel) || (added && CONCURRENCY_DOMAIN_CONTENT_REGEX.test(added))) {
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

export function isStylesheetAssetPath(relPosixPath: string): boolean {
  return /\.(?:css|scss|sass|less)$/i.test(relPosixPath.replace(/\\/g, '/'));
}

const STRAY_PROBE_FORBIDDEN_SOURCE_ROOTS = new Set(['src', 'lib', 'libs', 'cmd', 'internal']);

function isStrayReservedProbeArtifactPath(clean: string): boolean {
  const segs = clean.split('/');
  if (segs.length < 2) return false;
  if (segs[segs.length - 2]!.toLowerCase() !== '.probes') return false;
  const parentSegs = segs.slice(0, -2);
  if (parentSegs.some((s) => STRAY_PROBE_FORBIDDEN_SOURCE_ROOTS.has(s.toLowerCase()))) return false;
  const fileName = segs[segs.length - 1]!;
  return (
    PROBE_FILE_REGEX.test(fileName) ||
    fileName.toLowerCase() === PROBE_RECEIPT_FILE ||
    fileName.toLowerCase() === '.vitest.probe.config.mjs'
  );
}

export function isProductionSourcePath(relPosixPath: string): boolean {
  const clean = relPosixPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean) return false;
  if (isStrayReservedProbeArtifactPath(clean)) return false;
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
  const scannedText = addedText ? stripCommentsForRiskScan(addedText, clean) : '';
  const sqlRisk = addedText
    ? hasLinearSqlRisk(addedText, clean)
    : { hasDml: false, hasInterpolatedDml: false };
  if (
    scannedText &&
    (STRICT_CONTENT_REGEX.test(scannedText) ||
      STRICT_NATIVE_CONTENT_REGEX.test(scannedText) ||
      sqlRisk.hasInterpolatedDml)
  ) {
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
    scannedText &&
    (SOFT_STRICT_CONTENT_REGEX.test(scannedText) || sqlRisk.hasDml)
  ) {
    return true;
  }
  return false;
}
