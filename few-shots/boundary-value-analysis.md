# Boundary Value Analysis

Use BVA for ordered equivalence partitions to expose wrong comparisons, shifted limits and missing boundary checks.

## Method

- Derive limits from requirements. Determine inclusivity and the smallest meaningful input increment.
- For 2-value BVA, exercise each boundary value and its nearest neighbor across the boundary.
- For 3-value BVA, also exercise both immediate neighbors of each boundary value. Deduplicate values.
- Keep other inputs valid. Verify acceptance or rejection and any required effects. Do not invent limits.

## Example 1 — Integer quantity (2-value BVA)

Requirement: a quantity validator accepts integers from 2 to 5 inclusive. All other integers are rejected.

Design: partitions are integers below 2, 2–5 and above 5. Select 1, 2, 5 and 6 to cover the two separating boundaries.

### TC-001 — Validate lower and upper quantity limits

**Preconditions:**

- The quantity validator is open. Each validation is independent and does not save data.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Validate quantity 1 | Rejected |
| 2 | Validate quantity 2 | Accepted |
| 3 | Validate quantity 5 | Accepted |
| 4 | Validate quantity 6 | Rejected |

## Example 2 — Decimal upper limit (3-value BVA)

Requirement: a width validator accepts non-negative measurements up to 20.00 cm, in increments of 0.01 cm. Focus on the upper limit.

Design: the boundary values at the upper limit are 20.00 and 20.01. Their neighbors produce 19.99, 20.00, 20.01 and 20.02. The first value can expose an erroneous equality-only check.

### TC-002 — Validate the decimal upper limit

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Validate width 19.99 cm | Accepted |
| 2 | Validate width 20.00 cm | Accepted |
| 3 | Validate width 20.01 cm | Rejected |
| 4 | Validate width 20.02 cm | Rejected |
