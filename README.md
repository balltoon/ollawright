# ollawright

ollawright is a local software project for exploring web applications, generating manual functional test cases and automated tests, and running automated tests with Ollama and Playwright. The project is model-independent.

This initial repository contains the dependency configuration, nine [test design techniques](few-shots/), and the [manual test case format](TEST_CASE_FORMAT.md).

## Stack

- Node.js, TypeScript, and npm
- Fastify, React, and Vite
- Playwright, Playwright Test, the official Playwright MCP package, and the MCP TypeScript SDK
- Ollama HTTP API for local model access
- Markdown for documentation and test materials, and JSON for configuration

## Install dependencies

Use Node.js 24.12.0 or newer and npm 11 or newer. From the repository root, run:

```sh
npm ci
```

Dependency installation requires access to the npm registry.
