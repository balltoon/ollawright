# Error Guessing

Use experience with common failures to anticipate plausible defects. Convert each hypothesis into a reproducible functional check that can distinguish faulty behavior from required behavior.

## Method

- Consider likely errors in validation, calculations, persistence, object identity, retries and failure handling.
- Choose relevant fault hypotheses based on the functionality under test.
- Select data and an action sequence that can trigger each suspected error.
- Verify the required result and important side effects using observable evidence. Confirm the intended behavior before using a hypothesis as a test oracle.

## Example 1 — Stale object selection

Requirement: saving an edited inventory item changes only that item.

Hypothesis: the edit form retains a previously selected object ID. Use different IDs and distinct values, then inspect both persisted records.

### TC-001 — Detect stale selection during consecutive edits

**Preconditions:**

- Item A has price 20.00; item B has price 45.00. Both can be edited.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Edit A to 22.00 and save | A displays 22.00 |
| 2 | Open B for editing; change its price to 51.00 and save | B displays 51.00 |
| 3 | Reload and inspect both records | A remains 22.00; B remains 51.00 |

## Example 2 — Partial update after rejection

Requirement: changing a profile requires a valid email. If validation fails, no changed field is saved.

Hypothesis: the handler saves the display name before checking the email.

### TC-002 — Detect a partially saved rejected update

**Preconditions:**

- Profile name is Alex; email is alex@example.org.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Set name to Taylor, email to invalid-email, and save | Update is rejected with an email validation error |
| 2 | Reload the profile from persisted data | Name remains Alex; email remains alex@example.org |
