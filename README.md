# ollawright

## Overview

ollawright generates manual functional test cases with local Ollama models. It works from a written specification and can optionally explore a web application through Playwright MCP before designing tests. A local Fastify server serves the React workspace, coordinates model and browser calls, and saves results on disk.

## Requirements

- Windows, macOS, or Linux, with Node.js 24.12.0 or later, npm 11 or later, and a web browser.
- A running Ollama instance at `http://127.0.0.1:11434`. Install Ollama and download a local model with tool calling and a reported context window of at least 32K tokens. [Download Ollama](https://ollama.com/download)
- For web exploration, install the browser build for Playwright 1.66.1 using the platform command below. See the [Playwright system requirements](https://playwright.dev/docs/intro#system-requirements) for supported OS versions and [browser dependencies](https://playwright.dev/docs/browsers#install-system-dependencies).

`npm start` installs missing project packages from the lockfile and builds the workspace. Playwright MCP runs inside the application. Ollama, its models, and the Playwright browser build are installed separately.

## Installation

1. Install and start Ollama. If the server is inactive, run `ollama serve`. Download a compatible local model, for example with `ollama pull qwen3:8b`. [Ollama quickstart](https://docs.ollama.com/quickstart) · [Qwen3 model details](https://ollama.com/library/qwen3:8b)
2. From the repository root, run `npm ci --include=dev` to install the locked dependencies manually. You can skip this step when letting `npm start` install them. Package installation needs registry access if the packages are missing from the local npm cache.
3. For browser exploration, install the Playwright browser from the repository root.

   | Platform | Command |
   | --- | --- |
   | Windows | `npm exec -- playwright install chromium --no-shell` |
   | macOS or Linux | `npm exec -- playwright install chromium --only-shell` |

   Windows uses full Chromium in headless mode. macOS and Linux use Chromium Headless Shell. For text-only generation, skip this step.
4. Run `npm start` and open [http://127.0.0.1:8080](http://127.0.0.1:8080). The server runs in the background.
5. Run `npm stop` from the repository root to stop the server. If PowerShell blocks `npm.ps1`, use `npm.cmd` in place of `npm` in these commands.

`npm install` and `npm ci` apply a local patch to the Playwright Core 1.66.1 copy that runs the browser context. The patch makes selector generation read the HTML `id` attribute directly, so a form field named `id` cannot cause a valid snapshot ref to fail with `Ref not found`. The install hook checks the version and the expected code before patching.

## Usage

1. Choose a local **Model**. If a model you just installed is missing, select **Refresh models**. Use **Thinking** to select a mode reported by the model, when available. Set **Context window** from the sizes supported by the model. The picker starts at 32K tokens and initially selects 128K when available, or the largest offered size. Every Ollama chat request during generation uses a temperature of 0.6.
2. Enter your requirements in **Prompt**. Optionally select relevant methods under **Test design techniques**.
3. Leave **URL (optional)** empty to generate from the specification without a browser. Enter the starting URL of a web application to explore it through Playwright MCP. Exploration stays on that URL's origin. A URL mentioned only in the prompt is treated as text.
4. Select **Start**. While the run is active, the same button becomes **Stop**. Stopping keeps the test cases already saved.
5. Select **Open tests for this run** or **Open log** to see live results or the log in another tab.
6. To open an earlier set, select **Open tests**, choose its Markdown file, then select **Open selected tests** after the browser validates it. To reopen the server's original file for in-place editing, use a run address such as `http://127.0.0.1:8080/tests?run=0001`.
7. Expand a test case and select **Edit**. When you open results by their run address, **Save** updates the original Markdown file once the run has ended. For a file chosen through **Open tests**, **Save** downloads the complete revised Markdown. **Download tests** downloads the displayed set.

Refreshing a test viewer shows the last saved version and discards unsaved edits. Imported files use a `/tests?open=<id>` address and are kept in the browser session for that tab.

Test case content defaults to English regardless of the language of the prompt, application interface, browser tool results, or examples. Ask explicitly for another language to override the default. Structural headings and table headers stay in English. Original UI labels and application messages are preserved.

### Example prompts

**Without browser exploration** (leave **URL (optional)** empty)

> Design manual tests for a quantity field that accepts only integers from 1 through 99. Cover the boundaries and invalid input.

**With browser exploration** (set **URL (optional)** to your test application's start page)

> Explore the search page and design manual tests for matching results, no results, and clearing the query. Use the UI labels you find.

## Test design techniques

The [few-shots](few-shots/) directory contains Markdown reference examples of test design methods. Only techniques selected in the workspace are passed to the model. Their examples illustrate a method and do not define application requirements.

To add a technique, put a Markdown file directly in `few-shots/`, for example `my-technique.md`. The picker displays its name as **My technique**. The workspace reads the list when it opens. Click **Refresh test design techniques** to pick up additions, renames, and deletions without reloading the page. Files that stay in the list keep their selection, and added or renamed files start unchecked. Each generation reads the current contents of the selected files.

## Results

Each run creates a numbered pair in the local `results/` directory:

- `0001_tests.md` contains the saved test cases in the project's [Markdown format](prompts/test-generation.md). Each case includes a unique ID, a title, optional preconditions, and a table of actions with expected results.
- `0001_log.txt` is the plain-text run log. It includes settings, prompts, selected technique names, and the final outcome. Browser tool entries include parameters with credentials, typed text, form values, dialog input, and URL queries and fragments masked. Entries also include elapsed time, the size of the serialized MCP result in UTF-8 bytes (including any encoded images), and error messages with sensitive values masked.

Each Ollama request has a wall-clock duration and the API metrics available in its response. API durations are shown in milliseconds. Missing values appear as `N/A`. The summary includes the model request and browser call counts, browser errors, token totals, time to the first saved test case, and total generation time. Cancelled browser calls count as calls. Token totals specify coverage if only some chat requests reported a metric. Keep logs private when prompts or browser activity contain sensitive information.

The Markdown file grows as cases are saved. The `results/` directory is ignored by Git.
