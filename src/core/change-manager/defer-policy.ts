const DEFER_EN_SEVERITY_TERMS = 'critical|blocking|blocker|p0|sev[\\s._-]?[01]';

const DEFER_EN_DEFECT_TERMS =
  'auth(?:entication|orization)?[\\s_-]+bypass(?:es|ed|ing)?|privilege[\\s_-]+escalations?|broken[\\s_-]+access[\\s_-]+control|idor|sql[\\s_-]+injections?|sqli|command[\\s_-]+injections?|code[\\s_-]+injections?|remote[\\s_-]+code[\\s_-]+execution|rce|path[\\s_-]+traversals?|directory[\\s_-]+traversals?|xss|csrf|ssrf|security[\\s_-]+vulnerabilit(?:y|ies)|vulnerabilit(?:y|ies)|data[\\s_-]+loss(?:es)?|data[\\s_-]+corruptions?|double[\\s_-]+spend(?:s|ing)?';

const DEFER_ZH_SEVERITY_TERMS =
  '严\\s*重|嚴\\s*重|阻\\s*断|阻\\s*斷|阻\\s*塞|致\\s*命|高\\s*危|不\\s*可\\s*发\\s*布|不\\s*可\\s*發\\s*布';

const DEFER_ZH_DEFECT_TERMS =
  '安\\s*全\\s*漏\\s*洞|注\\s*入\\s*漏\\s*洞|漏\\s*洞|鉴\\s*权\\s*绕\\s*过|鑑\\s*權\\s*繞\\s*過|认\\s*证\\s*绕\\s*过|認\\s*證\\s*繞\\s*過|权\\s*限\\s*绕\\s*过|權\\s*限\\s*繞\\s*過|越\\s*权|越\\s*權|提\\s*权|提\\s*權|sql\\s*注\\s*入|命\\s*令\\s*注\\s*入|代\\s*码\\s*注\\s*入|代\\s*碼\\s*注\\s*入|代\\s*码\\s*执\\s*行|代\\s*碼\\s*執\\s*行|路\\s*径\\s*遍\\s*历|路\\s*徑\\s*遍\\s*歷|目\\s*录\\s*穿\\s*越|目\\s*錄\\s*穿\\s*越|跨\\s*站\\s*脚\\s*本|跨\\s*站\\s*腳\\s*本|数\\s*据\\s*丢\\s*失|數\\s*據\\s*丟\\s*失|数\\s*据\\s*损\\s*坏|數\\s*據\\s*損\\s*壞|资\\s*金\\s*损\\s*失|資\\s*金\\s*損\\s*失|超\\s*退|双\\s*花|雙\\s*花';

const DEFER_BLOCKING_PATTERN = new RegExp(
  `(?<![A-Za-z0-9])(?:${DEFER_EN_SEVERITY_TERMS}|${DEFER_EN_DEFECT_TERMS})(?![A-Za-z0-9])|(?:${DEFER_ZH_SEVERITY_TERMS}|${DEFER_ZH_DEFECT_TERMS})`,
  'i'
);

const DEFER_CLAUSE_SPLIT_RE =
  /[，,；;。、|\n]+|(?<!\bsev)(?<!\d)\.(?!\d)|\s+\/\s+|\b(?:but|however|although|though)\b|(?<!\b(?:not|never)\s+)\byet\b|但(?:是)?|然而|不过|不過|却|卻|可是|(?:且|并且|並且|以及|并|並|\band\b)(?=\s*(?:存在|仍有|仍存在|有|发现|發現|未修复|未修復|未解决|未解決|尚未|含|包含|出现|出現|发生|發生|触发|觸發|遗留|遺留|可能|导致|導致|has|have|contains?|exists?|unfixed|unresolved|remains?|still|leaves?|causes?))/gi;

const DEFER_EN_DOUBLE_NEG_LOOKBEHIND =
  '(?<!\\b(?:not|never|hardly|scarcely|cannot|unsure|uncertain|unverified)(?:\\s+(?:yet|really|truly|completely|entirely|fully|always|necessarily|guaranteed|sure|certain))?\\s+)(?<!n\'t(?:\\s+(?:yet|really|truly|completely|entirely|fully|always|necessarily|guaranteed|sure|certain))?\\s+)(?<!whether\\s+or\\s+not\\s+)';

const DEFER_EN_DEFENSE_LOOKAHEAD =
  '(?!(?:\\s+(?:protection|defense|defence|sanitization|sanitisation|sanitizer|sanitizers|escaping|validation|validator|validators|verification|check|checks|guard|guards|mitigation|filtering|filter|encoding|encoder|token|tokens|header|headers|control|controls|prevention|hardening|middleware|allowlist|allowlists|whitelist|whitelists|parameterization|parametrisation|firewall|policy|policies))\\b)';

const DEFER_ZH_DOUBLE_NEG_LOOKBEHIND =
  '(?<!有)(?<!是否)(?<!(?:不得|不是|并非|並非|绝非|絕非|绝不|絕不|不能保证|不能保證|无法保证|無法保證|难以保证|難以保證|不能确定|不能確定|尚不确定|尚不確定|无法确认|無法確認|并未确认|並未確認|未确认|未確認|尚未确认|尚未確認|无法排除|無法排除|尚未排除|未排除)(?:完全|绝对|絕對|彻底|徹底|真的|一定|必然|百分之百|毫|全)?)';

const DEFER_ZH_DEFENSE_LOOKAHEAD =
  '(?!\\s*(?:防护|防護|防御|防禦|校验|校驗|验证|驗證|过滤|過濾|转义|轉義|检测|檢測|拦截|攔截|拦截器|攔截器|保护|保護|机制|機制|措施|控制|加固|检查|檢查|策略|令牌|清洗|白名单|白名單|参数化|參數化|编码|編碼|中间件|中間件))';

// 1. Negated SEVERITY qualifier (`non-blocking`, `non-critical`, `not a P0`, `非阻断`, `非高危`, `无严重问题`, `无严重安全问题`):
//    NEVER consumes a following concrete security/vulnerability noun (so `non-blocking vulnerability`, `no critical auth bypass`,
//    `非阻断安全漏洞`, `无严重SQL注入` STILL BLOCK!).
const DEFER_EN_NEGATED_SEVERITY_RE = new RegExp(
  `${DEFER_EN_DOUBLE_NEG_LOOKBEHIND}(?<![A-Za-z0-9])(?:non[-\\s]?|not\\s+(?:a\\s+|an\\s+|any\\s+)?|no\\s+(?:known\\s+|detected\\s+|found\\s+)?|without\\s+(?:any\\s+)?)(?:${DEFER_EN_SEVERITY_TERMS})(?:\\s+(?:issue|issues|bug|bugs|defect|defects|item|items|problem|problems))?(?![A-Za-z0-9])`,
  'gi'
);

const DEFER_ZH_NEGATED_SEVERITY_RE = new RegExp(
  `${DEFER_ZH_DOUBLE_NEG_LOOKBEHIND}(?:未发现|未發現|没有发现|沒有發現|并未发现|並未發現|暂未发现|暫未發現|不构成|不構成|不存在|非|无|無|不|没有|沒有|并非|並非)\\s*(?:任何\\s*)?(?:${DEFER_ZH_SEVERITY_TERMS})(?:\\s*(?:安全\\s*)?(?:问题|問題|缺陷))?(?!\\s*(?:安全\\s*漏\\s*洞|注\\s*入|漏\\s*洞|越\\s*权|越\\s*權|提\\s*权|提\\s*權))`,
  'gi'
);

// 2a. Generic severity-modified vulnerability absence (`no critical vulnerability`, `没有发现严重安全漏洞`, `未发现高危漏洞`):
//     Strictly limited to generic `vulnerability`/`安全漏洞`/`漏洞` — NEVER swallows concrete defects like `no critical auth bypass` or `无严重SQL注入`!
const DEFER_EN_NEGATED_GENERIC_VULN_RE = new RegExp(
  `${DEFER_EN_DOUBLE_NEG_LOOKBEHIND}(?<![A-Za-z0-9])(?:no\\s+(?:known\\s+|detected\\s+|found\\s+)?|without\\s+(?:any\\s+)?)(?:(?:critical|blocking|severe|high)\\s+)(?:security[\\s_-]+)?vulnerabilit(?:y|ies)${DEFER_EN_DEFENSE_LOOKAHEAD}(?![A-Za-z0-9])`,
  'gi'
);

const DEFER_ZH_NEGATED_GENERIC_VULN_RE = new RegExp(
  `${DEFER_ZH_DOUBLE_NEG_LOOKBEHIND}(?:未发现|未發現|没有发现|沒有發現|并未发现|並未發現|暂未发现|暫未發現|不存在|无|無|没有|沒有)\\s*(?:任何\\s*)?(?:严\\s*重|嚴\\s*重|高\\s*危)\\s*(?:安\\s*全\\s*)?漏\\s*洞${DEFER_ZH_DEFENSE_LOOKAHEAD}`,
  'gi'
);

// 2b. Absence-of-defect negation (`no XSS vulnerability`, `without data loss`, `未发现SQL注入漏洞`, `无SQL注入`):
//     No severity modifier allowed before concrete defects (`no critical auth bypass` & `无严重SQL注入` MUST stay blocked!);
//     NEVER strips when followed by defense/control words (`无XSS防护`, `without XSS sanitizer`, `no CSRF middleware`).
const DEFER_EN_NEGATED_DEFECT_RE = new RegExp(
  `${DEFER_EN_DOUBLE_NEG_LOOKBEHIND}(?<![A-Za-z0-9])(?:no\\s+(?:known\\s+|detected\\s+|found\\s+)?|without\\s+(?:any\\s+)?|not\\s+(?:a\\s+|an\\s+|any\\s+)?)(?:${DEFER_EN_DEFECT_TERMS})(?:\\s+(?:vulnerabilit(?:y|ies)|issue|issues|bug|bugs|defect|defects|risk|risks))?${DEFER_EN_DEFENSE_LOOKAHEAD}(?![A-Za-z0-9])`,
  'gi'
);

const DEFER_ZH_NEGATED_DEFECT_RE = new RegExp(
  `${DEFER_ZH_DOUBLE_NEG_LOOKBEHIND}(?:未发现|未發現|没有发现|沒有發現|并未发现|並未發現|暂未发现|暫未發現|不构成|不構成|不存在|无|無|没有|沒有)\\s*(?:任何\\s*)?(?:(?:${DEFER_ZH_DEFECT_TERMS})|(?<![A-Za-z0-9])(?:${DEFER_EN_DEFECT_TERMS})(?![A-Za-z0-9]))(?:\\s*(?:安全|注入)?(?:漏洞|风险|風險|问题|問題))?${DEFER_ZH_DEFENSE_LOOKAHEAD}`,
  'gi'
);

const DEFER_UNCERTAIN_CLAUSE_RE =
  /(?:是否|有无|有無)[^\n]{0,24}(?:未验证|未驗證|待验证|待驗證|待确认|待確認|未知|不确定|不確定)|(?:并未确认|並未確認|尚不确定|尚不確定|不能保证|不能保證|无法保证|無法保證)|(?:cannot|can't|unable\s+to)\s+(?:guarantee|confirm|verify|check|rule\s+out)/i;

export const VALID_SPEC_GAP_NOTE_REGEX = /^UNSPECIFIED\s*[:：]\s*\S.{9,}/i;
export const MAX_UNAPPROVED_DEFERRALS = 3;

export function isBlockingDeferItem(rawItem: string): boolean {
  // NFKC + strip ALL Unicode Format control chars (ZWSP, soft hyphen U+00AD, word joiner U+2060, LRM/RLM U+200E/F, BOM)
  const normalized = rawItem.normalize('NFKC').replace(/\p{Cf}/gu, '');
  const clauses = normalized
    .split(DEFER_CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    if (DEFER_UNCERTAIN_CLAUSE_RE.test(clause)) {
      if (DEFER_BLOCKING_PATTERN.test(clause)) {
        return true;
      }
      continue;
    }
    // Order: generic severity-modified vulnerability absence -> direct defect absence -> standalone severity qualifiers -> low severity
    const strippedNegated = clause
      .replace(DEFER_EN_NEGATED_GENERIC_VULN_RE, ' ')
      .replace(DEFER_ZH_NEGATED_GENERIC_VULN_RE, ' ')
      .replace(DEFER_EN_NEGATED_DEFECT_RE, ' ')
      .replace(DEFER_ZH_NEGATED_DEFECT_RE, ' ')
      .replace(DEFER_EN_NEGATED_SEVERITY_RE, ' ')
      .replace(DEFER_ZH_NEGATED_SEVERITY_RE, ' ')
      .replace(
        /(?:严\s*重|嚴\s*重)(?:程度|性|度|等级|等級|级别|級別)?\s*[:：]?\s*(?:低|轻|輕|微|一般)/g,
        ' '
      );
    if (DEFER_BLOCKING_PATTERN.test(strippedNegated)) {
      return true;
    }
  }
  return false;
}
