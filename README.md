# Schultz

An AI agent that picks up GitHub issues and submits pull requests automatically. Label an issue `ai-todo`, and Schultz will clone the repo, implement the change using Claude, run the tests, and open a PR.

## How it works

1. Polls the target repo every N minutes for open issues labeled `ai-todo`
2. Clones the repo to a temp directory and creates a branch (`ai/issue-{number}-{slug}`)
3. Runs Claude Code CLI non-interactively to implement the issue
4. Runs the test suite — opens a PR on pass, comments with failure output on fail
5. Swaps the label to `ai-complete` or `ai-failed`

## Setup

### 1. Create GitHub labels on the target repo

```bash
gh label create ai-todo --repo owner/repo --color 0075ca
gh label create ai-complete --repo owner/repo --color 0e8a16
gh label create ai-failed --repo owner/repo --color d93f0b
```

### 2. Create a GitHub fine-grained PAT

Go to **GitHub → Settings → Developer settings → Fine-grained tokens**.

- Repository access: your target repo only
- Permissions: Contents (read/write), Issues (read/write), Pull requests (read/write)

### 3. Configure environment

```bash
cp .env.example .env
```

Fill in `GITHUB_TOKEN` and `TARGET_REPO`.

### 4. Claude authentication — pick one

**Option A — claude.ai subscription (no extra cost)**

The `docker-compose.yml` mounts `~/.claude` from the host into the container. As long as you're logged in locally (`claude auth login`), no API key is needed.

**Option B — Anthropic API key**

Uncomment `ANTHROPIC_API_KEY` in `docker-compose.yml` and set it in `.env`.

## Running

### Docker (recommended)

```bash
docker compose up -d
docker compose logs -f
```

### Local (for testing)

Requires `gh` and `claude` in your PATH.

```bash
npm install
npx env-cmd -f .env npm run start:dev
```

## Configuration

| Variable | Default | Description |
|---|---|---|
| `GITHUB_TOKEN` | required | Fine-grained PAT |
| `TARGET_REPO` | required | `owner/repo` |
| `TRIGGER_LABEL` | `ai-todo` | Label that triggers the agent |
| `COMPLETE_LABEL` | `ai-complete` | Applied on success |
| `FAILED_LABEL` | `ai-failed` | Applied on failure |
| `POLL_INTERVAL_MINUTES` | `5` | How often to poll |
| `TEST_COMMAND` | `npm test` | Command to run tests |
| `INSTALL_COMMAND` | `npm ci` | Run before tests |
| `TEST_CWD_SUBDIR` | `backend` | Subdirectory to run tests in (for monorepos) |
| `ALLOWED_AUTHORS` | `` | Comma-separated GitHub logins allowed to trigger agent. Empty = allow all. |
| `CLAUDE_TIMEOUT_MS` | `600000` | Max time for Claude to run (10 min) |
| `TEST_TIMEOUT_MS` | `300000` | Max time for tests (5 min) |

## Building the image

The GitHub Actions workflow builds and pushes to GHCR on every push to `main`, or can be triggered manually with an optional version tag.

```bash
docker pull ghcr.io/xtenduke/schultz:latest
```
