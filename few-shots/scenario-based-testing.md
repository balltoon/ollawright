# Scenario-Based Testing

Derive tests from realistic sequences of user actions and system responses. Cover important alternative paths and failures across a workflow.

## Method

- Identify the actor, goal, initial conditions, main path, alternatives and failure paths.
- Follow each selected path through its business outcome. Check intermediate effects and the final state.
- Include relevant retries, interrupted steps and loops. Choose meaningful loop counts such as zero, one and repeated iterations.
- Prioritize scenarios by functional risk. Use independent initial data and verify effects in connected modules.

## Example 1 — Successful collection order

Requirement: a customer can select an in-stock item, confirm the order, and collect it. Confirmation reserves one unit; collection completes the order without reserving another unit.

Design: main path select → confirm → collect. Verify order state and inventory at both changes.

### TC-001 — Complete a collection order

**Preconditions:**

- Item A has 5 available units. A customer has no pending reservation for A.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Select one unit of A for collection; confirm | Order is Confirmed; 4 units remain available |
| 2 | Mark the confirmed order as collected | Order is Completed; 4 units remain available |
| 3 | Reopen order history | Exactly one completed order exists for this purchase |

## Example 2 — Failed attachment followed by retry

Requirement: a form uploads and validates its attachment during submission. Only PDF attachments are accepted. A rejected attachment creates no submission; a valid retry creates exactly one submission.

Design: alternative path upload failure → correct attachment → retry → submitted.

### TC-002 — Recover from a failed attachment upload

**Preconditions:**

- The submission accepts PDF attachments only. Submission list is empty for this user. Prepare a TXT file and a valid PDF.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Submit a completed form with the TXT attachment | Submission is rejected; no submission record exists |
| 2 | Replace the attachment with the valid PDF and resubmit the completed form | Submission succeeds and includes the PDF |
| 3 | Reopen the submission list | Exactly one new submission exists, with the valid PDF attached |
