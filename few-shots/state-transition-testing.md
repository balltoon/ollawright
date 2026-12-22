# State Transition Testing

Derive tests from an object's current state, triggering events, conditions and expected next state. Check valid transitions, invalid transitions and significant transition sequences.

## Method

- Identify the states, events, guard conditions and effects.
- Build a state/event table, including events that retain the current state and events that are invalid.
- Cover significant valid and invalid transitions. Attempt invalid transitions only through an available interface; otherwise verify that the action is unavailable.
- Cover relevant consecutive transitions and round trips. Check the state and required data effects after each event. State coverage alone can miss defects in individual transitions.

## Example 1 — Document review

Requirement: a Draft document can be submitted for review and its title can be edited. The title is retained throughout review. In Review, approve changes it to Approved and request changes returns it to Draft. A Draft cannot be approved. An Approved document is terminal.

Design:

| State | Submit | Approve | Request changes |
|-------|--------|---------|-----------------|
| Draft | In Review | Invalid | Invalid |
| In Review | Invalid | Approved | Draft |
| Approved | Invalid | Invalid | Invalid |

### TC-001 — Review round trip and final approval

**Preconditions:**

- A document exists in Draft with title Initial. The test interface allows attempts to invoke the listed actions in every state.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Attempt Approve in Draft | Rejected; state remains Draft |
| 2 | Submit | In Review |
| 3 | Request changes | Draft |
| 4 | Change title to Revised; submit | In Review; title Revised |
| 5 | Approve | Approved; title Revised |
| 6 | Attempt Request changes | Rejected; state remains Approved |

## Example 2 — Ticket re-opening

Requirement: an Open ticket can be resolved. A Resolved ticket can be reopened. Both transitions preserve its comments and assignee. An Open ticket can be assigned without changing state; assigning a Resolved ticket is rejected without changing the assignee or state.

Design: exercise the Open → Resolved → Open round trip and Assign in both states.

### TC-002 — Assignment and re-opening across states

**Preconditions:**

- An Open ticket has one comment, "Investigation complete", and no assignee. Assignment can be attempted in either state.

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | Assign to Morgan | Open; assignee Morgan |
| 2 | Resolve | Resolved |
| 3 | Attempt assignment to Casey | Rejected; remains Resolved; assignee Morgan |
| 4 | Reopen | Open; original comment retained; assignee Morgan |
| 5 | Assign to Casey | Open; assignee Casey |
