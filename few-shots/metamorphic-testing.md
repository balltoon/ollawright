# Metamorphic Testing

Compare the results of a source test and one or more follow-up tests using a justified relation between their inputs and outputs. Useful when a complete expected output is difficult to calculate.

## Method

- Identify a relation implied by the actual requirements or a known property of the operation.
- Execute a source test. Change its input in a controlled way to obtain a follow-up test.
- Hold unrelated conditions and data constant. Compare the outputs using the specified relation.
- Specify an observable comparison. A violated relation indicates a failure, but further investigation may be needed to identify which execution is incorrect.

## Example 1 — Search result sorting

Requirement: sorting changes the order of a fixed search result set without changing its membership. Prices are distinct.

Relation: ascending and descending price sorts return identical sets of IDs in reverse order.

### TC-001 — Reverse the sort order without losing records

**Preconditions:**

- A stable catalogue has at least three matches for "lamp" with distinct prices, spanning multiple pages. No product changes during the test.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Search for "lamp"; sort by ascending price; record every ID across all pages | All returned prices are in ascending order |
| 2 | Keep the search fixed; sort by descending price; record every ID across all pages | Prices are in descending order; the ID sequence is the reverse of step 1, with no omissions or duplicates |

## Example 2 — Recipe scaling

Requirement: ingredient quantities scale in direct proportion to the number of servings. Use quantities that need no rounding.

Relation: doubling servings doubles every ingredient quantity and preserves the ingredient set.

### TC-002 — Double the serving count

**Preconditions:**

- A recipe for two servings contains 100 g flour and 200 ml milk.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Show the quantities for two servings | Flour 100 g; milk 200 ml |
| 2 | Change the serving count to four | Flour 200 g; milk 400 ml; the ingredient set is unchanged |
