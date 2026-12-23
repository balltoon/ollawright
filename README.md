# ollawright

ollawright generates and edits manual functional test cases using local Ollama models. It can explore an application in a browser when a task includes an application address.

## Start and stop

Use Node.js 24.12.0 or newer and npm 11 or newer. From the repository root, run `npm start`. It installs missing project dependencies from the npm lockfile, builds the frontend, and prints `http://127.0.0.1:8080` after the server is ready. Dependency installation requires access to the npm registry when packages are missing from the local npm cache.

Open the printed address in your browser. The server continues to run after the terminal closes. Running `npm start` again reports the address of the existing instance. If another application owns port 8080, startup reports the conflict.

Start [Ollama](https://ollama.com/download) with at least one local model that supports tool calling. ollawright connects to `http://127.0.0.1:11434`.

Run `npm stop` from the repository root to stop this instance and release its port. To restart, run `npm stop` followed by `npm start`. On Windows, use `npm.cmd start` and `npm.cmd stop` if the PowerShell execution policy blocks `npm.ps1`.

## Use the workspace

The workspace loads local models when it opens and selects the sole model automatically when only one is available. Use **Refresh models** to check the connection and update the list without clearing the prompt. The browser stores the selected model and the parameters you choose. A saved parameter is applied only if the model still supports it.

**Thinking** shows the values reported by the selected model. **Context window** offers sizes that double from 32K up to the model's reported maximum and includes the exact maximum. The initial selection is 128K when available, or the largest offered size. If the reported maximum is unknown or below 32K, the control shows **No supported window**.

Enter a prompt and optionally select techniques from **Test design techniques**. Use Tab to reach the picker, Enter to open it, Space to toggle a focused technique, and Escape to close the list.

Leave **URL (optional)** empty to generate from the prompt without a browser. Fill it in to start browser exploration at that address. Bare domain names use HTTPS. Bare localhost and IP addresses use HTTP. An explicit HTTP or HTTPS scheme takes precedence. URLs mentioned in the prompt are part of the task description.

Select **Start** to run one generation job with the selected model settings. The button changes to **Stop** while the job is running. Each run loads the [system instruction and test case format](prompts/test-generation.md) and the full text of the selected techniques from disk. The user prompt is passed unchanged. The system instruction defaults test case content to English and preserves original UI labels.

**Open tests for this run** and **Open log** open live views in separate tabs. Closing the workspace leaves the job running. **Stop** cancels the model request and browser session and keeps the test cases already saved. The workspace reports the final count, elapsed time, and outcome.

Each run creates a numbered pair in `results/`, such as `0001_tests.md` and `0001_log.txt`. The log records the generation settings, prompts, selected technique names, tool activity, request timings, token counts when available, and save outcomes. It redacts labeled credentials and URL query strings and records browser result summaries.

## Review and edit test cases

Use **Open tests** to choose a `.md` file from any folder. The browser checks every test case against the [test case format](prompts/test-generation.md). When the button changes to **Open selected tests**, select it to open the viewer in a new tab. Invalid or unreadable files show an error in the workspace.

For a file from generation, select **Open tests for this run** or open `http://127.0.0.1:8080/tests?run=0001` with the desired run number. The viewer shows the test case count and starts with each case collapsed. Select a case to view its preconditions and steps. **Download tests** downloads the displayed Markdown. Editing a file from an active run becomes available when the run ends.

Select **Edit** in an expanded case to change its ID, title, preconditions, actions, and expected results. Enter one precondition per line and keep each action and expected result on one line. IDs must use the `TC-001` format and be unique in the file.

For a file chosen through the browser, **Save** downloads the entire updated Markdown file. For a file from generation, **Save** writes the edited case to the original Markdown file. **Cancel**, selecting **Edit** again, or leaving or reloading the page discards the unsaved edits. If a save fails, the page shows an error and keeps the edits in the editor.

## Browser exploration from the backend

Backend callers use `app.explore(task, { signal, onEvent })` with a separate authorized application URL, a prompt, and the selected model, thinking mode, and context window. The promise resolves with the final answer. The callback receives content fragments, browser calls and results, operation times, token counts when Ollama provides them, and the outcome. The supplied abort signal cancels the job. Application shutdown also cancels active jobs.

Each job opens a fresh headless Chromium session. Cookies, pages, and tabs are shared across tool calls within that job. Navigation, redirects, and browser requests stay on the supplied HTTP or HTTPS origin, so external sign-in pages and assets on other origins are outside the job's scope. Browser tools support page interaction, forms, snapshots, screenshots for image-capable models, and console and network inspection. Tools for arbitrary code, request modification, and local file access are excluded. Job-owned browser resources and temporary tool files are released at the end of the job.

On Windows, exploration uses the full Chromium build in headless mode. On macOS and Linux, it uses Chromium Headless Shell. If the browser is missing, use `npm exec -- playwright install chromium --no-shell` on Windows or `npm exec -- playwright install chromium --only-shell` on macOS and Linux.

## Architecture

Vite builds the React and TypeScript frontend. Fastify serves the workspace at `/`, test cases at `/tests`, and the live log at `/log` on `127.0.0.1:8080`. Imported Markdown stays in browser memory. The editor uses `/api/test-results` for files from generation. Fastify checks the file revision and replaces the file atomically. The npm commands use Node.js to run the server as a detached background process and communicate over a local control channel specific to the checkout. Once Fastify releases the port, `npm stop` gives the background process up to ten seconds to finish exiting.

Fastify reads model metadata from the local Ollama API with `GET /api/tags` and `POST /api/show`. These endpoints exclude cloud models. Each metadata request times out after ten seconds so an unresponsive Ollama instance cannot leave the controls loading indefinitely. During generation, the frontend polls Fastify once per second for live status and results.

Generation uses one message history with streaming `POST /api/chat`. The `save_test_case` tool validates one complete Markdown case at a time and saves it immediately. When browser exploration is enabled, Fastify connects the official Playwright MCP server and client through `InMemoryTransport`. The model chooses subsequent browser actions and receives tool results in the same history.
