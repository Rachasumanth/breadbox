# Cloudflare edge and AWS failover

Breadbox is served through the `breadbox-edge` Worker at:

- `https://breadbox-edge.breadbox-sumanth.workers.dev`

The Worker proxies requests to the healthy AWS backend and checks `/health` every minute. The `BREADBOX_ROUTING` Workers KV namespace is only a routing hint: health is written on transitions (never every minute), active-origin writes are change-only, and KV write failures (e.g. the free-tier 1,000 puts/day limit) are logged and ignored so the edge keeps serving the primary backend.

## Failover flow

1. Primary backend is AWS profile `account3` (`breadbox-prod`).
2. On repeated primary health failures, the Worker calls the authenticated `breadbox-failover` Lambda Function URL in `account2`.
3. The Lambda starts the stopped `breadbox-failover` EC2 replica.
4. The Worker switches routing to the replica after its `/health` endpoint passes.
5. After the primary stays healthy for `FAILBACK_AFTER_MS` (5 minutes), routing returns to primary and the Lambda stops the replica for reuse.

Origins accept traffic only with the shared `x-api-key` header injected by the Worker. Direct requests to an EC2 address receive `403`.

## Durable user data

Accounts, sessions, project metadata, commits, comments, invites, and chat are snapshotted to **AWS S3** (`BREADBOX_S3_BUCKET`, prefix `persistence/`) so primary and failover instances restore the same user data. The API compresses the local SQLite/store snapshot, writes it to S3 after mutations, and restores it before opening local state on startup. Cloudflare D1 remains supported as a legacy fallback (`CLOUD_PERSISTENCE_BACKEND=d1` or when no S3 bucket is configured). Secrets live only in encrypted AWS SSM parameters.

## Secrets

Worker secrets:

- `ORIGIN_SHARED_SECRET`
- `BACKUP_CONTROLLERS` — JSON list of `{ "name", "url", "token" }` failover controller endpoints

AWS persistence (SSM `/breadbox/production/env`):

- `CLOUD_PERSISTENCE_BACKEND=s3`
- `BREADBOX_S3_BUCKET=breadbox-deploy-319368088299-ap-south-1`
- `BREADBOX_S3_REGION=ap-south-1`
- `BREADBOX_S3_PREFIX=persistence/`

Lambda environment variables:

- `AMI_ID` — optional cold-start fallback image
- `SUBNET_ID`
- `SECURITY_GROUP_ID`
- `INSTANCE_PROFILE`
- `FAILOVER_TOKEN`
- `INSTANCE_TYPE`
