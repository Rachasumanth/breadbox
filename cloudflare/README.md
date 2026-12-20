# Cloudflare edge and AWS failover

Breadbox is served through the `breadbox-edge` Worker at:

- `https://breadbox-edge.breadbox-sumanth.workers.dev`

The Worker proxies requests to the healthy AWS backend and checks `/health` every minute. Health state, the active origin, and pending failover state live in the `BREADBOX_ROUTING` Workers KV namespace.

## Failover flow

1. Primary backend is AWS profile `account3` (`breadbox-prod`).
2. On repeated primary health failures, the Worker calls the authenticated `breadbox-failover` Lambda Function URL in `account2`.
3. The Lambda starts the stopped `breadbox-failover` EC2 replica.
4. The Worker switches routing to the replica after its `/health` endpoint passes.
5. After the primary stays healthy for `FAILBACK_AFTER_MS` (5 minutes), routing returns to primary and the Lambda stops the replica for reuse.

Origins accept traffic only with the shared `x-api-key` header injected by the Worker. Direct requests to an EC2 address receive `403`.

## Durable user data

Accounts, sessions, project metadata, commits, comments, invites, and chat live in Cloudflare D1 database `breadbox-user-data`. The API compresses local SQLite/store snapshots, writes them to D1 after mutations, and restores them before opening local state on startup. D1 credentials are stored only in encrypted AWS SSM parameters.

## Secrets

Worker secrets:

- `ORIGIN_SHARED_SECRET`
- `BACKUP_CONTROLLERS` — JSON list of `{ "name", "url", "token" }` failover controller endpoints

Lambda environment variables:

- `AMI_ID` — optional cold-start fallback image
- `SUBNET_ID`
- `SECURITY_GROUP_ID`
- `INSTANCE_PROFILE`
- `FAILOVER_TOKEN`
- `INSTANCE_TYPE`
