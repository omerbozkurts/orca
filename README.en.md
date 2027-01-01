<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/orca-yatay-koyu.svg">
    <img src="docs/logo/orca-yatay.svg" alt="Orca" width="320">
  </picture>
</p>

<p align="center">
  Runs a team of AI coding agents on your project. Nothing reaches it until you approve.
</p>

<p align="center">
  <a href="#getting-started">Getting started</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#features">Features</a> ·
  <a href="README.md">Türkçe</a>
</p>

![Writing a request in Orca, approving the plan and agents working in parallel](docs/gorsel/orca-en.webp)

<p align="center"><sub>Recorded with the sample project, which simulates the team flow without calling a model.</sub></p>

You describe what you want, an orchestrator proposes a team and a plan, and specialists work in parallel. Orca runs on your own computer and opens in the browser.

The interface is available in Turkish and English. Orca starts in Turkish. To switch, click **EN** at the top right. The user guide ([KILAVUZ.md](KILAVUZ.md)) and the architecture document ([MIMARI.md](MIMARI.md)) are in Turkish only.

## How it works

1. A new project starts with only the orchestrator. Write your request in a sentence or two, and it proposes the team and the plan it needs.
2. For a new product, a Researcher and a System Architect work first. They write their findings and decisions to the `docs/` folder, and the build plan comes to you for a separate approval.
3. Once you approve, specialists work in parallel in separate git copies of the project. Managers review and merge what they deliver.
4. The merged work goes through the project's own test, lint and build commands and a review by the quality team. Problems are fixed in up to three rounds.
5. You see the result with a quality report. It is applied to your project when you approve it.

![The team proposed by the orchestrator and a plan waiting for approval](docs/gorsel/plan-en.png)

You can also give small jobs to a single agent. Team runs use noticeably more tokens than a single agent.

## Features

- **Your own team.** Add agents, managers, departments and roles on the chart, drag an agent to another manager, and save a team as a template for other projects. The orchestrator cannot change a field you have edited.
- **Seniority.** Senior specialists use a strong model, mid a balanced one, junior a fast one. Seniors and mids can split work among the agents below them. A larger pyramid uses more tokens.
- **Any model.** Use your Claude Code, Codex or GitHub Copilot account, the Anthropic, OpenAI and Gemini APIs, OpenAI-compatible services and local models. Each agent can have its own provider and model. You can sign in to Codex, GitHub Copilot and OpenRouter from inside Orca. Codex and OpenAI need the Codex CLI installed.
- **Automatic switching.** When a connection reaches its usage limit, its agents can move to another model and the run continues. Orca tells you when this happens.
- **Run your project.** The **Run** button at the bottom left starts your project and gives you a link to open it.
- **Budget.** Set a budget per run in the orchestrator's settings. It is an estimate and only counts spending through API keys.

### Workflow and history

Follow every task on a board, list or timeline, and choose a free, Kanban or Scrum way of working. Past runs can be replayed on the chart.

![Workflow board showing tasks by status](docs/gorsel/is-akisi-en.png)

## Before you approve a command

Commands you approve run with your own permissions, so read them first. Check commands also run code written by the agents.

## Getting started

You need Node.js 24 and Git installed. A GitHub account is not required, and your project does not have to be a git repository.

```powershell
npm install
npm run dev        # http://127.0.0.1:5173
```

| Command | Purpose |
|---|---|
| `npm test` | Unit and integration tests |
| `npm run e2e` | Browser tests (Edge) |
| `npm run e2e:olcek` | Measures the frame rate of a chart with 50 agents |
| `npm run typecheck`, `npm run lint` | Static checks |
| `npm run build`, `npm start` | Runs everything from one server, http://127.0.0.1:4317 |

Environment variables: `ORCA_FAKE_SPEED` (simulation speed, default 1), `ORCA_PORT`, `ORCA_WEB_PORT`, `ORCA_DATA_DIR` (default `%LOCALAPPDATA%\Orca`).
