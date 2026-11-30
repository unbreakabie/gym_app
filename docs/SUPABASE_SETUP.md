# Connect the app to Supabase

This takes about 20 minutes and only has to be done once. You need a free Supabase account
(supabase.com). Until it's done, the app keeps running in demo mode.

## 1. Create the project

1. On supabase.com, click **New project**.
2. Name: `pulse`. Pick a strong database password and save it in your password manager.
3. Region: **Central EU (Frankfurt)** or **West EU (Ireland)**, so the data stays in the EU.
4. Wait about 2 minutes until the project is ready.

## 2. Create the tables and security rules

1. Open **SQL Editor** → **New query**.
2. Paste everything from `supabase/migrations/20261130000000_init.sql` and click **Run**.
   It should say "Success. No rows returned".
3. New query again: paste `supabase/seed.sql` and click **Run**. This adds the four plans,
   the three workout plans and the usual weekly schedule.

## 3. Add yourself as admin

In a new SQL query, with your own name and email:

```sql
insert into public.staff (name, email, is_owner) values ('Mike', 'o.teu@email.pt', true);
```

The email must be lowercase. `is_owner = true` makes this account an admin: it sees every client and every PT. This is the only person you add by SQL. Everyone else is added
from the app.

## 4. Make sign-in send a code instead of a link

1. **Authentication → Sign In / Providers → Email**: make sure Email is enabled.
2. **Authentication → Emails → Templates**. In both **Magic Link** and **Confirm signup**,
   replace the body with:

   ```html
   <h2>O teu código Pulse</h2>
   <p>Escreve este código na app para entrares:</p>
   <p style="font-size:28px;letter-spacing:6px"><strong>{{ .Token }}</strong></p>
   <p>O código é válido durante 1 hora. Se não foste tu, ignora este email.</p>
   ```

   Subject: `O teu código Pulse`.
3. **Important for real use:** Supabase's built-in email only sends a few emails per hour.
   Before clients start using the app, set up your own email sender under
   **Authentication → Emails → SMTP Settings** (for example Brevo or Resend, both have free plans).

## 5. Connect the app

1. **Project Settings → API**. Copy the **Project URL** and the **anon / publishable** key.
   (Never put the `service_role` / secret key in the app.)
2. In your `pulse-giz` folder, copy `.env.example` to a new file named `.env` and fill in both values.
3. Restart the app with a clean cache:

   ```
   npx expo start --tunnel -c
   ```

## 6. First steps in the app

1. Sign in with your admin email. You get a code by email.
2. **Hoje → Equipa e horário → Gerar horário** creates the next 4 weeks of classes.
   To change the usual week, edit the `schedule_template` table in **Table Editor**
   (leave `trainer_id` empty for classes you run yourself).
3. Add each PT under **Adicionar PT** with their email. They sign in with that email.
4. Each PT adds their own clients (**Clientes → Novo**). A client signs in with the email
   their PT used.

The demo is still there: on the sign-in screen, tap **Ver a versão de demonstração**.

## Who sees what

| | Admin | PT | Client |
|---|---|---|---|
| Clients | All | Only their own | Only themselves |
| PT notes on a client | All | Their clients | Never |
| Payments, measurements | All | Their clients | Their own |
| Class schedule and who booked | All | All | Schedule and free places only |
| Add PTs, generate schedule | Yes | No | No |

These rules are enforced by the database itself, so they hold even if the app has a bug.
They are tested in `supabase/tests/rls_test.sql` (54 checks).

## Running the security tests (optional, for developers)

With a local PostgreSQL 15 or newer:

```
PGHOST=localhost PGUSER=postgres ./supabase/tests/run.sh
```
