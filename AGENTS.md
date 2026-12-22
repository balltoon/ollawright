# ollawright

## Project purpose

ollawright is a local application for generating manual functional test cases and automated tests, exploring web applications, and running automated tests. Use the Ollama HTTP API for local models. Keep the application independent of any specific language model. Codex is a development tool and stays out of application dependencies.

Use TypeScript and Node.js with Fastify for the backend, React and Vite for the frontend, and npm for package management. Use Playwright for browser interaction and Playwright Test with TypeScript for automated tests. Use the official Playwright MCP with the MCP TypeScript SDK for browser exploration. Use Markdown for documentation, test design techniques, and manual test cases. Use JSON for configuration.

## Architecture

- Apply KISS and YAGNI. Choose the simplest solution that fully meets the current requirements.
- Reuse existing functionality and avoid duplication. Add abstractions and dependencies only for demonstrated needs.
- Get approval before broad refactoring. Look for ways to simplify the implementation you touch.
- Keep the architecture free of databases, Docker, separately hosted MCP servers, RAG, vector databases, third-party agent frameworks, cloud AI providers, and other infrastructure that lacks a current need.
- Explore applications under test through their browser interfaces.
- Keep test design technique Markdown files directly in `few-shots/` and present them in a single alphabetical list.
- The user defines the task, provides context, and specifies the permitted business operations. The model chooses the exploration sequence and the tools it needs. ollawright manages technical execution.
- Keep product-specific business logic out of ollawright. Restrict exploration only when technically necessary or required by the user's authorization.
- Include test design techniques in model context only when the user explicitly selects them. Show users what context is sent to the model and make any changes to their prompts visible.
- Follow `prompts/test-generation.md` for the generated manual test case format.
- Use only a dark theme throughout the user interface.

## Development

- Work in small, complete iterations. Address one concrete problem per task, stay within the agreed scope, and keep the application working after each functional iteration.
- Write maintainable code with clear names for variables, functions, and components. Remove unused code and temporary stubs.
- Handle errors explicitly and predictably. Do not conceal errors through automatic substitutions or alternate mechanisms.
- Introduce limits and timeouts only when technically necessary and document their purpose and justification. Do not silently truncate user data or context. Make automatic retries explicit.

## Business logic protection

- Change existing business logic, functional behavior, or business rules only within the scope explicitly requested by the user.
- Get user approval before introducing new business rules or defining unspecified expected behavior. Ask for clarification when business requirements are ambiguous or contradictory.
- Preserve existing functional behavior during refactoring, optimization, and other technical changes. Report out-of-scope business logic issues without fixing them.
- Do not change requirements, expected results, or test assertions solely to make tests pass.
- Keep the application under test and its business rules intact during exploration. Report discovered defects. Treat observed behavior as evidence and derive expected results from agreed requirements.
- Interact with the application, including creating, editing, and deleting test data, only within the user's task and granted permissions.

## Environment and dependencies

- Check the tools and dependencies needed for each task. Install missing components from official sources using stable, compatible releases and verify that they work.
- Prefer project-local dependencies and lock their versions in the npm lockfile.
- Upgrade working components only when necessary. Preserve user settings and leave unrelated projects untouched.
- Keep installation and startup instructions current.

## Security and local processing

- Process model requests locally. Keep external AI providers and hidden telemetry out of the application. Do not transmit user data to third-party services.
- Allow network interaction with applications the user explicitly identifies as test targets. Control filesystem access.
- Keep secrets, passwords, and tokens out of the repository.
- Require explicit user action before executing model-generated code.

## Project skills

Use project skills in `.agents/skills/` when relevant to the task.

- Use `quality-assurance` after functional changes for implementation quality, review, and testing.
- Use `frontend-design` when developing or changing the user interface, including verification.
- Use `documentation` when changing architecture, functionality, installation, configuration, or startup.

Write project skills in English and get approval before creating additional skills. Use them only for developing ollawright and keep them out of prompts and context sent to local models at runtime.

## Documentation

Write user-facing and technical documentation in English. Document the current product and maintain these files as they are introduced.

- `README.md` describes the product and covers installation, configuration, startup, and usage when available.
- `AGENTS.md` defines standing development instructions.
- `prompts/test-generation.md` defines the generation instructions and the Markdown format for manual test cases.
- Start maintaining `CHANGELOG.md` with the first product release to record significant changes between releases.

Maintain a brief overview of the application architecture in `README.md` as features are implemented. Create separate architecture documentation only when there is a justified need.

Identify and update affected documentation in the same iteration. Remove obsolete instructions and verify documented commands when possible. Create additional documents only when needed. Report task results without creating a separate report file for each task.

## Running the application

- Once startup scripts are available, use `npm start` to start the application and `npm stop` to stop it. To restart it, run `npm stop` followed by `npm start`.
- After changes that affect the running application, restart it, verify that it is reachable, and leave it running for user verification. Skip the restart for documentation and skill changes.
- Keep installation and operation simple. Get approval before introducing new required user commands.

## Git and task completion

Use `main` as the primary branch. Keep unrelated user changes out of commits. Write commit messages in English and push only when explicitly requested.

Scale verification to the scope and risk of the change. For functional changes, verify the affected behavior and check for regressions.

Complete each iteration in this order.

1. Check the implementation against the task requirements.
2. Review the changes.
3. Verify the affected functionality.
4. Run the necessary automated tests.
5. Fix issues within the task scope.
6. Update affected documentation.
7. Restart the application if the changes require it.
8. Verify the application after the restart.
9. Create a separate Git commit for the completed task.
10. Provide a concise final report.

Communicate with the user and write final reports in Russian. State what was implemented and verified, which checks were skipped and why, any open issues, how to verify the result independently, and the commit hash. Report success after all mandatory checks pass and critical issues are resolved.

Stop once the current task is complete. Start the next task only when the user explicitly requests it.
