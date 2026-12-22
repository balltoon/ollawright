# Manual test case format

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
- Return only test cases.
- Keep intermediate exploration commentary out of the answer.
- Do not include additional sections, explanations or code fences.
