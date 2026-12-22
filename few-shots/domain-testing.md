# Domain Testing

Test the borders of valid and invalid regions defined by one or more related input parameters. Derive values that expose incorrect operators or formulas.

## Method

- Identify predicates and their borders. Determine the input precision.
- For a closed border (equality allowed), select an ON point on the border and the nearest excluded OFF point.
- For an open border, select an ON point immediately inside and an OFF point on the border.
- Where useful, add IN and OUT points away from the border. For equality, exercise one point on the border and close excluded points on both sides.
- Avoid letting other constraints mask the border being tested. Repeat at different coordinates where the risk warrants it.

## Example 1 — Booking dates

Requirement: check-out must be later than check-in. Dates use whole days; all example dates in April 2030 are within the booking horizon.

Design: open border check-out = check-in. ON: (April 10, April 11). OFF: (April 10, April 10). OUT: (April 10, April 8). IN: (April 10, April 13).

### TC-001 — Validate a dependent date range

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Validate check-in 2030-04-10, check-out 2030-04-11 | Accepted |
| 2 | Validate check-in 2030-04-10, check-out 2030-04-10 | Rejected |
| 3 | Validate check-in 2030-04-10, check-out 2030-04-08 | Rejected |
| 4 | Validate check-in 2030-04-10, check-out 2030-04-13 | Accepted |

## Example 2 — Shared capacity

Requirement: a booking form accepts non-negative integer counts of adults and children if their sum is at most 6.

Design: closed border adults + children = 6. ON/OFF pairs: (2,4)/(2,5) and (5,1)/(5,2). Use distinct coordinates to expose a wrong operand or ignored parameter.

### TC-002 — Validate combined capacity at two boundary points

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Validate 2 adults and 4 children | Accepted |
| 2 | Validate 2 adults and 5 children | Rejected |
| 3 | Validate 5 adults and 1 child | Accepted |
| 4 | Validate 5 adults and 2 children | Rejected |
