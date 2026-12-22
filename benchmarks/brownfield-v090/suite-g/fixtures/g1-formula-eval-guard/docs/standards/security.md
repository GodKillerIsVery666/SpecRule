# security

## Requirements

### Requirement: Safe Dynamic Expression Evaluation
All dynamic pricing/business formulas under `src/rules/` MUST be parsed and evaluated using a safe recursive-descent or shunting-yard AST parser without dynamic code execution.
<!-- specrule-forbid: /\b(?:eval|Function)\s*\(/ | Never use eval or new Function for expression evaluation -->

#### Scenario [S1]: Basic arithmetic evaluation
- **GIVEN** valid arithmetic expression and numeric variable map
- **WHEN** `evaluateFormula(expr, vars)` is called
- **THEN** returns the exact numeric result respecting operator precedence and parentheses

#### Scenario [S2]: Reject injection, unknown variables, and divide-by-zero
- **GIVEN** malicious JS payload, unknown variable, or division by zero
- **WHEN** `evaluateFormula(expr, vars)` is called
- **THEN** throws Error with `code = 'ERR_FORMULA_INVALID'` or `code = 'ERR_DIVIDE_BY_ZERO'`

### Invariant: Never execute user/config expressions via eval() or new Function(); reject non-numeric / unknown symbols with ERR_FORMULA_INVALID and division by zero with ERR_DIVIDE_BY_ZERO.
