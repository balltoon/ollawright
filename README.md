# ollawright

ollawright is a local application for designing software tests. The current version provides a dark workspace for editing a prompt and choosing from nine [test design techniques](few-shots/).

## Start and stop

Use Node.js 24.12.0 or newer and npm 11 or newer. From the repository root, run `npm start`. It installs missing project dependencies from the npm lockfile, builds the frontend, and prints `http://127.0.0.1:8080` after the server is ready. Dependency installation requires access to the npm registry when packages are missing from the local npm cache.

Open the printed address in your browser. The server continues to run after the terminal closes. Running `npm start` again reports the address of the existing instance. If another application owns port 8080, startup reports the conflict.

Run `npm stop` from the repository root to stop this instance and release its port. To restart, run `npm stop` followed by `npm start`. On Windows, use `npm.cmd start` and `npm.cmd stop` if the PowerShell execution policy blocks `npm.ps1`.

## Use the workspace

Enter or paste a prompt. Open **Test design techniques** to select multiple techniques. Use Tab to reach the picker, Enter to open it, Space to toggle a focused technique, and Escape to close the list. Technique names come from the Markdown headings and are refreshed on a new build.

Model settings, refresh commands, **Open tests**, and generation controls are disabled in this version. Prompts and selections are held in the current page. The repository also contains the [manual test case format](TEST_CASE_FORMAT.md).

## Review test results

Open `http://127.0.0.1:8080/tests` to view ten sample test cases. All cases start selected and collapsed. Select a case title to see its preconditions and steps. Change the selection with **Select all** or the individual checkboxes. The selection count and **Run (N)** update together.

Choose **Headless** or **Headed** for the browser mode, and use **Download tests** to select Markdown or CSV. These choices are local to the page. Downloads, execution, and log viewing are disabled. The timer displays `00:00` and result fields are blank.

## Architecture

Vite builds the React and TypeScript frontend. Fastify serves the same build at `/` for the workspace and `/tests` for the results view on `127.0.0.1:8080`. The npm commands use Node.js to run the server as a detached background process and communicate over a local control channel specific to the checkout. Once Fastify releases the port, `npm stop` gives the background process up to ten seconds to finish exiting.
