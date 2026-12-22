# Decision Table Testing

Derive tests from rules whose outcomes depend on combinations of conditions.

## Method

- List conditions and resulting actions. Create one column per feasible rule in a decision table.
- Check that rules are consistent and cover all relevant combinations. Exclude impossible combinations.
- Merge rules only when a condition cannot affect the outcome under the remaining conditions.
- Select concrete data for each retained rule and verify every resulting action. Preserve separate rules when needed to expose incorrect logic.

## Example 1 — Document publishing

Requirement: a document can be published only if it is approved AND its required metadata is complete. Otherwise publishing is denied without changing publication status.

Design:

| Condition / action | R1 | R2 | R3 | R4 |
|--------------------|----|----|----|----|
| Approved | Y | Y | N | N |
| Metadata complete | Y | N | Y | N |
| Publish | Y | N | N | N |

### TC-001 — Exercise all publication rules

**Preconditions:**

- Four separate unpublished documents exist with the condition combinations R1–R4 above.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Publish R1 (approved, complete) | Published |
| 2 | Publish R2 (approved, incomplete) | Denied; remains unpublished |
| 3 | Publish R3 (unapproved, complete) | Denied; remains unpublished |
| 4 | Publish R4 (unapproved, incomplete) | Denied; remains unpublished |

## Example 2 — Shipping fee

Requirement: membership OR an order subtotal of at least 50 grants free shipping. Otherwise shipping costs 5. Use whole currency units.

Design: member/non-member × subtotal below 50/at least 50 gives four rules. Keep both single-true combinations to expose an incorrect AND condition.

### TC-002 — Verify shipping fee for each decision rule

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Calculate shipping for a member, subtotal 50 | Fee 0 |
| 2 | Calculate shipping for a member, subtotal 40 | Fee 0 |
| 3 | Calculate shipping for a non-member, subtotal 50 | Fee 0 |
| 4 | Calculate shipping for a non-member, subtotal 40 | Fee 5 |
