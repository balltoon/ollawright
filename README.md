# ollawright

ollawright is a local application that generates paired manual functional test cases and Playwright TypeScript tests. Its workspace accepts a prompt and lets you choose from nine [test design techniques](few-shots/).

## Start and stop

Use Node.js 24.12.0 or newer and npm 11 or newer. From the repository root, run `npm start`. It installs missing project dependencies from the npm lockfile, builds the frontend, and prints `http://127.0.0.1:8080` after the server is ready. Dependency installation requires access to the npm registry when packages are missing from the local npm cache.

Open the printed address in your browser. The server continues to run after the terminal closes. Running `npm start` again reports the address of the existing instance. If another application owns port 8080, startup reports the conflict.

For model settings, start [Ollama](https://ollama.com/download) with at least one local model installed. ollawright connects to `http://127.0.0.1:11434`.

Run `npm stop` from the repository root to stop this instance and release its port. To restart, run `npm stop` followed by `npm start`. On Windows, use `npm.cmd start` and `npm.cmd stop` if the PowerShell execution policy blocks `npm.ps1`.

## Use the workspace

The workspace loads local models when it opens and selects the sole model automatically when only one is available. Use **Refresh models** to check the connection and update the list without clearing the prompt. The browser stores the selected model and the parameters you choose. A saved parameter is applied only if the model still supports it. Generation requires a model with native tool calling.

**Thinking** shows the values reported by the selected model. **Context window** offers sizes that double from 32K up to the model's reported maximum and includes the exact maximum. The initial selection is 128K when available, or the largest offered size. If the reported maximum is unknown or below 32K, the control shows **No supported window**.

Enter the test requirements and one unambiguous authorized application address in **Prompt**. Include any test credentials and test data in the prompt. An address without a scheme uses HTTP. Include `https://` for an HTTPS application. Browser requests and redirects stay on the selected origin.

Open **Test design techniques** to select multiple techniques. Use Tab to reach the picker, Enter to open it, Space to toggle a focused technique, and Escape to close the list. Technique names come from the Markdown headings and are refreshed on a new build. At the start of each job, ollawright reads the selected files from disk and sends their full contents to Ollama.

Select the model and context window, then choose **Start**. The job runs on the backend and continues if you reload or close the page. The timer and saved-pair count reflect the current job when you reopen the workspace. **Stop** cancels the active Ollama request and browser work and preserves finished pairs. **Refresh test design techniques** and **Open tests** are disabled.

Each run writes a numbered `results/NNNN_tests.md`, a live `results/NNNN_log.txt`, and a standalone `results/NNNN_autotests/` project. Each successful save adds one manual case to the Markdown and writes its corresponding `tests/TC-NNN.spec.ts`. Generation leaves generated specs unexecuted. The generated project's README covers setup and running reviewed specs outside ollawright. The diagnostic log masks common credential fields in the prompt and omits generated source, thinking, and raw browser output.

## Review test results

Open `http://127.0.0.1:8080/tests` to view ten sample test cases. All cases start selected and collapsed. Select a case title to see its preconditions and steps. Change the selection with **Select all** or the individual checkboxes. The selection count and **Run (N)** update together.

Choose **Headless** or **Headed** for the browser mode, and use **Download tests** to select Markdown or CSV. These choices are local to the page. Downloads, execution, and log viewing are disabled. The timer displays `00:00` and result fields are blank.

## Browser exploration from the backend

Backend callers use `app.explore(task, { signal, onEvent })` with an authorized application URL, the prompt containing that URL, and the selected model, thinking mode, and context window. The promise resolves with the final answer. The callback receives content fragments, browser calls and results, operation times, token counts when Ollama provides them, and the outcome. The supplied abort signal cancels the job. Application shutdown also cancels active jobs.

Each job opens a fresh headless Chromium session. Cookies, pages, and tabs are shared across tool calls within that job. Navigation, redirects, and browser requests stay on the supplied HTTP or HTTPS origin, so external sign-in pages and assets on other origins are outside the job's scope. Browser tools support page interaction, forms, snapshots, screenshots for image-capable models, and console and network inspection. Tools for arbitrary code, request modification, and local file access are excluded. Job-owned browser resources and temporary tool files are released at the end of the job.

Exploration uses the Chromium headless shell installed for the project's Playwright version. If Chromium is missing, install it with `npm exec -- playwright install chromium --only-shell`.

## Architecture

Vite builds the React and TypeScript frontend. Fastify serves the same build at `/` for the workspace and `/tests` for the results view on `127.0.0.1:8080`. The npm commands use Node.js to run the server as a detached background process and communicate over a local control channel specific to the checkout. Once Fastify releases the port, `npm stop` gives the background process up to ten seconds to finish exiting.

Fastify reads model metadata from the local Ollama API with `GET /api/tags` and `POST /api/show`. These endpoints exclude cloud models and read metadata without inference. Each metadata request times out after ten seconds so an unresponsive Ollama instance cannot leave the controls loading indefinitely. The workspace does not poll Ollama or retry requests automatically.

Browser exploration connects the official Playwright MCP server and MCP client inside the backend through `InMemoryTransport`. The backend adapts the reported tool schemas for local Ollama, streams `POST /api/chat`, and sends tool results and screenshot images back in the job's message history. The model chooses which browser tools to call and in what order.

Generation uses the same browser session and chat history for every test pair in a run. It reads the latest [generation instruction and manual case format](prompts/test-generation.md) at startup and adds the backend `save_test_case` tool. The tool stages both files before committing a pair and confirms success after both writes. The backend copies the standalone Playwright project files from the reusable template without installing dependencies during generation.
