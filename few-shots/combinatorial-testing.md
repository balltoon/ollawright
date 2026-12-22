# Combinatorial Testing

Cover interactions between input parameters or configurations with a manageable set of combinations. Pairwise coverage targets every feasible combination of values for each pair of parameters.

## Method

- Identify relevant parameters, representative values and constraints.
- Select a set of combinations covering the chosen interaction strength. Verify the coverage against all feasible pairs or t-way combinations.
- Derive an expected result for every combination from requirements.
- Add targeted tests for higher-order risks and invalid combinations where appropriate. Pairwise coverage alone does not guarantee coverage of three-way interactions.

## Example 1 — Report export

Requirement: reports support PDF or CSV, English or French, and compact or detailed layouts. All eight combinations are valid. Compact includes ID only; detailed includes ID and Quantity. English labels are Item/Quantity; French labels are Article/Quantité. Item and Article display the item ID.

Design: four combinations cover every pair of values between the three parameters.

### TC-001 — Cover pairwise export settings

**Preconditions:**

- A report contains one row, ID A17 with quantity 4. Start each export independently and open the exported file.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Export PDF, English, compact | A PDF opens with column Item and row A17 only |
| 2 | Export PDF, French, detailed | A PDF opens with columns Article and Quantité and row A17, 4 |
| 3 | Export CSV, English, detailed | A CSV opens with columns Item and Quantity and row A17, 4 |
| 4 | Export CSV, French, compact | A CSV opens with column Article and row A17 only |

## Example 2 — Constrained delivery preferences

Requirement: delivery is Paper or Digital, notifications are On or Off, and language is English or French. Digital requires notifications On. Saving a valid combination preserves all three settings.

Design: exclude Digital/Off from the valid combination set. The following five combinations cover all feasible pairs. Use a separate rejection test for Digital/Off if it can be submitted.

### TC-002 — Cover feasible preference pairs

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Save Digital, On, English; reopen | All three values are retained |
| 2 | Save Digital, On, French; reopen | All three values are retained |
| 3 | Save Paper, Off, English; reopen | All three values are retained |
| 4 | Save Paper, Off, French; reopen | All three values are retained |
| 5 | Save Paper, On, English; reopen | All three values are retained |
