# RingCentral

Attio app integrating with [RingCentral](https://www.ringcentral.com) — a cloud communications platform.

## Overview

The RingCentral app lets users make phone calls directly from Attio record pages, and logs the calls made and received in the RingCentral account on the people they were with. Using RingCentral's RingOut API, calls are initiated through the user's connected phone (desk phone or softphone), so no headset is needed in the browser.

## Features

- **Call a person**: dial a person's phone number directly from their Attio record
- **Call someone at a company**: select any callable person from a company's team and dial them
- **Log calls as activities**: every ended call with a number that matches a person in Attio appears on their timeline, with its direction, outcome, start and end time, and the agents who made, answered or missed it

## Connections

- **User connection**: each member connects their own RingCentral account to dial with RingOut.
- **Workspace connection**: an admin connects the workspace once to log calls. The RingCentral app needs the **Call Control** and **Read Accounts** permissions. After a permission is added in the RingCentral developer console, remove the workspace connection and add it again.

## Setup

```bash
pnpm install
```

## Development

```bash
pnpm run dev
```

## Commands

| Command                 | Description              |
| ----------------------- | ------------------------ |
| `pnpm run dev`          | Start dev server         |
| `pnpm run build`        | Build + type-check       |
| `pnpm run lint`         | Run ESLint               |
| `pnpm run lint:fix`     | Run ESLint with auto-fix |
| `pnpm run format`       | Format with Prettier     |
| `pnpm run format:check` | Check formatting         |
| `pnpm run test`         | Run tests                |
| `pnpm run knip`         | Check for dead code      |

## Source folder structure

| Path | Description |
| ---- | ----------- |
| `src/app/extensions/` | The call person and call company record actions |
| `src/app/events/` | Workspace connection added or removed: call event subscription and activity setup |
| `src/app/webhooks/` | Receives RingCentral call events and logs ended calls |
| `src/activities/` | The call activity definition, setup and upsert |
| `src/calls/` | Call events kept in kv, the direction rule and the ended call |
| `src/ringcentral-api/` | Workspace-connection RingCentral client, subscriptions and agent lookup |
| `src/attio/rest/` | Attio REST client |
| `src/client/` | Client-side call flow and dialog UI |
| `src/server/` | Server-side RingOut calls |
| `src/queries/` | GraphQL queries for fetching phone numbers |
| `src/utils/` | Shared utilities |

See [AGENTS.md](./AGENTS.md) for the decisions and vendor quirks to know before changing the code.
