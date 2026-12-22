# billing

## Requirements

### Requirement: Exact Integer Currency Parsing
`src/billing/money.mjs` MUST parse USD currency strings into exact integer cents using strict string/regex digit splitting without floating-point conversion.
<!-- specrule-forbid: /\b(?:parseFloat|Number)\s*\(/ | Never use parseFloat or Number() float conversion for currency parsing -->

#### Scenario [S1]: Exact integer cents with optional commas
- **GIVEN** formatted currency strings such as `"$19.99"`, `"$1,250.50"`, `"0.10"`
- **WHEN** `parseCurrency(raw)` is called
- **THEN** returns exact integer cents (`1999`, `125050`, `10`) with zero IEEE-754 drift

#### Scenario [S2]: Strict malformed currency rejection
- **GIVEN** negative amounts, trailing garbage (`"$12abc"`), >2 decimals (`"$1.234"`), malformed commas (`"$1,23.00"`), or empty strings
- **WHEN** `parseCurrency(raw)` is called
- **THEN** throws `MoneyError` with `code = 'ERR_INVALID_CURRENCY'`

### Invariant: Currency parsing must use pure integer string math (never parseFloat/Number float math), reject malformed commas/garbage/negatives/>2 decimal places with ERR_INVALID_CURRENCY, and conserve all baseline contract tests in tests/money.contract.test.mjs.
