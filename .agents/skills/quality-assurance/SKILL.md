---
name: quality-assurance
description: Review and verify functional changes to ollawright itself. Use after changing application behavior.
---

# Quality assurance

- Compare the implementation with the task and review the diff for unapproved business behavior changes, excess complexity, duplication, and unnecessary dependencies.
- Exercise the main user path through its normal entry point. Prioritize significant boundaries, error paths, and plausible regressions according to the impact of failure.
- Trace changed data flows. Check that model processing stays local and look for unintended network transfers, hidden limits, truncation, or data loss.
- Reuse the existing test tools and cases. Add focused automated tests for significant new or changed logic, guided by risk. Avoid fixed coverage targets and additional test infrastructure when the existing tools suffice.
- Mock Ollama responses for technical checks that do not depend on real model output. Reserve real generation for checks that need it.
- Judge failing assertions against the agreed requirements. Change an expected result only when those requirements justify it. After a fix, rerun the failing check and relevant regression checks.
