# Finance Tracker Backend API

Express API backed by PostgreSQL. All authenticated endpoints use the backend's HttpOnly cookie session; the frontend must send credentials with requests.

## Local setup

1. Copy `.env.example` to `.env` and set `DATABASE_URL`.
2. Set `JWT_SECRET` to a random value at least 32 characters long.
3. In PowerShell, run `npm.cmd install`, `npm.cmd run migrate`, and `npm.cmd run dev`.

The API defaults to `http://localhost:4000`. `npm run migrate` applies ordered SQL files from `migrations/` and records them in `schema_migrations`.

## Render setup

Create a PostgreSQL database and set `DATABASE_URL`, `JWT_SECRET`, `APP_ORIGIN`, `PUBLIC_API_URL`, and `CORS_ORIGIN` in the backend service. `CORS_ORIGIN` should exactly match the deployed frontend origin; the default production origin is `https://finance-tracker-jqy6.onrender.com`. Use `npm run migrate && npm start` as the start command. Configure SMTP for password reset and provider credentials for Google or Apple sign-in when those features are needed.

## Main endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Public health and database configuration status |
| POST | `/api/v1/auth/signup` | Create an email/password account |
| POST | `/api/v1/auth/login` | Sign in |
| POST | `/api/v1/auth/logout` | Revoke the current session |
| GET | `/api/v1/auth/session` | Restore the current session |
| POST | `/api/v1/auth/password/forgot` | Send a password-reset email |
| POST | `/api/v1/auth/password/reset` | Set a password with a reset token |
| GET/POST/PATCH/DELETE | `/api/v1/transactions` | List and manage transactions |
| GET/POST/PUT/DELETE | `/api/v1/accounts` | Manage financial accounts |
| GET/POST/PUT/DELETE | `/api/v1/budgets` | Manage monthly budgets |
| GET/POST/PUT/DELETE | `/api/v1/savings-goals` | Manage savings goals |
| GET/POST/PUT/DELETE | `/api/v1/money-journal` | Manage journal entries |
| GET/POST/PUT/DELETE | `/api/v1/calendar-events` | Manage calendar events |
| GET | `/api/v1/dashboard`, `/api/v1/reports` | Dashboard and report summaries |

Fresh PostgreSQL schema only; existing Supabase users and financial data are not imported.
