# CEO Command Center — Deployment & Environment Runbook

## Current repository topology

This repository is a monorepo. It contains two independently deployable applications:

- `frontend/`: Next.js web application
- `backend/`: Express API

Do not deploy the repository root as a Railway service. The root has no package manifest and is not a deployable application.

## Railway service layout

Use two Railway services connected to the same GitHub repository and release branch:

| Service | Root Directory | Start Command | Health Check |
|---|---|---|---|
| CEO Command Center Web | `/frontend` | `npm start` | `/` |
| CEO Command Center API | `/backend` | `npm start` | `/health` |

Configure each service to deploy only after the selected branch has passed GitHub Actions CI.

The existing Railway service was previously configured against the repository root and its first deployment failed during Railpack detection. Correct its root directory to `/frontend` before using it as the web service. Create a separate API service with root directory `/backend`. Do not point both services at the same root directory.

## Backend environment variables

Required:

- `NODE_ENV=production`
- `PORT` — supplied by Railway
- `TRUST_PROXY=true` — only because Railway is the trusted reverse proxy
- `DATABASE_URL` — PostgreSQL connection string
- `DB_POOL_MAX=10` — adjust for the database connection limit
- `JWT_SECRET` — independent random secret, at least 32 bytes
- `SERVICE_API_KEY` — independent random secret, at least 32 bytes
- `CEO_BOOTSTRAP_KEY` — independent one-time CEO registration secret, at least 32 bytes
- `FRONTEND_URL` — exact production frontend origin, no wildcard; comma-separated only when multiple exact origins are required

Optional integrations:

- `BILLING_PLATFORM_URL`
- `BILLING_JWT_SECRET`
- `N8N_WEBHOOK_URL`

Never commit real values to Git. Do not reuse the old service API key that was exposed in an earlier workflow export. Rotate it before connecting n8n.

## Frontend environment variables

Required for a deployed web/API connection:

- `NEXT_PUBLIC_API_URL=https://YOUR_API_DOMAIN/api`

Optional external modules:

- `NEXT_PUBLIC_BILLING_URL`
- `NEXT_PUBLIC_HRMS_URL`
- `NEXT_PUBLIC_CRM_URL`

These are public URLs, not secrets. The corresponding external applications must already exist and expose compatible APIs before being described as live modules.

## Database initialization

1. Provision a PostgreSQL database outside this application service.
2. Set `DATABASE_URL` in the API service.
3. Review the current Drizzle schema and the target database before applying changes.
4. Apply schema changes through the approved migration process. The repository currently includes `db:generate` and `db:push`; `db:push` is a development/bootstrap convenience and must not be run blindly against an existing production database.
5. Verify `/ready` returns HTTP 200 before connecting the frontend.

Do not run migrations against a production database until its existing tables and data have been backed up and reviewed.

## First CEO account

The initial account is created once through the registration page using the `CEO_BOOTSTRAP_KEY` configured in the API environment. The bootstrap endpoint refuses to create another account after the first user exists.

After successful registration, keep the required environment variable configured and rotate it to a new independent random value if you want to retire the one-time setup key. The database role for the initial account is `ceo`; the endpoint refuses further registration once any user exists.

## Release and smoke-test sequence

1. Confirm backend and frontend GitHub Actions jobs pass.
2. Configure PostgreSQL and the required API environment variables.
3. Deploy the API service and confirm:
   - `/health` returns HTTP 200.
   - `/ready` returns HTTP 200 with database status `ok`.
4. Configure the frontend origin in `FRONTEND_URL`.
5. Deploy the web service with `NEXT_PUBLIC_API_URL`.
6. Complete first CEO bootstrap.
7. Verify login, logout, refresh, dashboard, approvals, meetings, and notifications.
8. Verify unauthorized requests receive 401 and non-CEO requests to executive APIs receive 403.
9. Connect n8n only after rotating the service credential and reconnecting provider credentials in n8n's credential store.
10. Verify the external Billing, CRM, and HRMS integrations independently. Do not infer availability from a configured URL.

## External dependencies and release blockers

A production-ready live URL requires all of the following:

- A PostgreSQL connection string and a database with the expected schema
- Backend secrets configured in Railway
- A frontend origin and API URL configured correctly
- A successful API and frontend deployment
- External Billing/CRM/HRMS credentials and API contracts for those modules to show live data
- n8n access and provider credentials for live workflow execution

Do not create paid infrastructure, change production DNS, run destructive migrations, or activate live workflows without explicit approval.
