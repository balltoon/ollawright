# Equivalence Partitioning

Group inputs or other relevant values that should receive equivalent treatment. Choose representatives to cover different behavior efficiently.

## Method

- Identify non-empty, mutually exclusive partitions that cover the relevant input domain.
- Include valid and invalid partitions. Separate categories with different expected processing.
- Select at least one representative from each relevant partition. If parameters interact, consider the combinations separately.
- Isolate invalid inputs where possible so one rejection cannot hide another defect. Use boundary value analysis for ordered boundaries.

## Example 1 — Ticket quantity

Requirement: an integer ticket quantity from 1 to 10 is valid. Integers outside this range are invalid.

Design: below range (-3), within range (5), above range (15).

### TC-001 — Validate representative ticket quantities

**Preconditions:**

- The quantity validator is open and does not save data.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Validate -3 | Rejected |
| 2 | Validate 5 | Accepted |
| 3 | Validate 15 | Rejected |

## Example 2 — Support request routing

Requirement: Billing and Invoices route to Finance, Login and Password Reset route to Account Support, and an empty category is rejected. These are the only available categories.

Design: Finance (Invoices), Account Support (Login), missing category (empty). Values are grouped by their specified routing outcome.

### TC-002 — Check each routing partition

**Preconditions:**

- A valid request body is prepared. Use a new request for each submission.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Submit category Invoices | A request is created in the Finance queue |
| 2 | Submit category Login | A request is created in the Account Support queue |
| 3 | Submit without a category | Submission is rejected and no request is created |
