# Finance Tracker

Finance Tracker is a responsive React/Vite finance dashboard with transaction management, accounts, budgets, savings goals, a money journal, and a financial calendar. The frontend connects to an Express API backed by PostgreSQL; authentication sessions are stored in HttpOnly cookies.

## Run locally

1. Start PostgreSQL and configure `DATABASE_URL` in `backend/.env` using `backend/.env.example` as a guide.
2. In PowerShell, start the backend:

   ```powershell
   cd backend
   npm.cmd install
   npm.cmd run migrate
   npm.cmd run dev
   ```

3. In another terminal, copy `finance-tracker/.env.example` to `.env.local`, then start the frontend:

   ```powershell
   cd finance-tracker
   npm.cmd install
   npm.cmd run dev
   ```

The API defaults to `http://localhost:4000`, and Vite defaults to `http://localhost:5173`. To use the local sample dashboard without a backend, run Vite in development without `VITE_API_URL`; this demo mode stores sample edits in the browser and does not create an account.

## Render deployment

Create a Render PostgreSQL database and a backend web service rooted at `backend`. Set the backend start command to `npm run migrate && npm start`, then configure:

Generate a `JWT_SECRET` locally with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` and save it directly in Render's environment settings.

| Backend variable | Value |
|---|---|
| `DATABASE_URL` | Render PostgreSQL internal connection URL |
| `JWT_SECRET` | Random secret of at least 32 characters |
| `APP_ORIGIN` | Deployed frontend URL |
| `PUBLIC_API_URL` | Deployed backend URL |
| `CORS_ORIGIN` | Deployed frontend URL |
| `DATABASE_SSL` | `true` if required by the database connection |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | SMTP credentials for password-reset email |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional Google sign-in credentials |
| `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | Optional Apple sign-in credentials |

Set the frontend service root directory to `finance-tracker`, build command to `npm run build`, and publish directory to `dist`. The production build defaults to `https://finance-tracker-backend-j7n7.onrender.com`; set `VITE_API_URL` in Render to override it for another backend. Frontend `VITE_*` variables are embedded at build time, so redeploy after changing them.

For OAuth providers, register `${PUBLIC_API_URL}/api/v1/auth/oauth/google/callback` or `${PUBLIC_API_URL}/api/v1/auth/oauth/apple/callback` as the provider callback URL. OAuth credentials and SMTP are needed only for those flows; email/password sign-up and login use the backend directly.

This is a fresh database setup: existing Supabase users and finance data are not migrated, and the previous Supabase project is left untouched. Run `npm run migrate` against the new PostgreSQL database to create the schema before serving traffic.

## Currency preferences

Choose a preferred currency from **Settings**. Monetary records remain stored in Kenyan shillings (KES); displayed amounts and new transaction entries use KES-based daily exchange rates. Rates are provided by the [Exchange API](https://github.com/fawazahmed0/exchange-api).
