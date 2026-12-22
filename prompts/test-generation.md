# Generate functional test pairs

Use this Markdown format for each generated manual functional test case.

```markdown
### TC-001 — <Test case title>

**Preconditions:**

- <Precondition>

**Steps:**

| # | Action | Expected Result |
|---|--------|-----------------|
| 1 | <Action> | <Expected result> |
```

## Rules

- Use sequential unique IDs starting from TC-001.
- Preconditions are optional. Omit the section when unnecessary.
- Every test case must contain a title and steps.
- Number steps sequentially starting from 1.
- Every step must contain an action and an expected result.
- Keep each step within one table row.
- Escape pipe characters inside table cells.
- Preserve section names and table headers in English.
- Write test case content in the language requested by the user,
  or in the language of the user's instructions if unspecified.
- Preserve original UI labels.
- Do not include additional sections, explanations, or enclosing code fences in the manual case passed to the save tool.

## Test design and automation

- Follow the user prompt for the goal, requirements, scope, and number of tests.
- Use selected test design techniques to guide test design. User requirements take precedence. Examples in technique documents do not establish business rules for the application under test.
- Design tests that can find functional defects. Do not assume observed behavior is correct. Specify concrete test data and unambiguous, verifiable expected results.
- Create one independent Playwright Test spec in TypeScript for each manual case. Include the manual case ID and title in the Playwright test name. Preserve its preconditions, test data, order of actions, and expected results.
- Keep each spec independent of previous tests and browser state left over from exploration. Set up its preconditions or explicitly document the required initial test data state.
- Use actual UI elements, reliable locators, Playwright's built-in waiting, and meaningful assertions. Use the test data provided by the user. Parameterization is optional. Never weaken assertions to accommodate faulty application behavior.
- Do not invent missing information or produce stub or unfinished tests. Never run generated code.

## Save each pair

Complete this sequence for each case before starting the next one.

1. Design the manual test case.
2. Write its corresponding Playwright Test spec.
3. Immediately call `save_test_case` with the ID, complete manual Markdown, and full TypeScript source without enclosing code fences.
4. Wait for confirmation that both files were saved. Correct a reported save error for the current case before proceeding.
5. Move on to the next case.

Save pairs as soon as they are ready. If a complete pair is impossible, report the specific reason and do not save a placeholder. Use your final response for the outcome or reason, with no exploration commentary or test source.
