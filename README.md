# FestFlow – Department Event Manager

Plan an event, coordinate tasks, and manage expenses in one place. Plain HTML/CSS/JS front end (no build step) on a real Supabase backend (Auth, Postgres, Row Level Security, Realtime). No demo data, no localStorage.

## Features
- Email/password sign-up and sign-in
- Events: create, edit, delete (owner), status (Planning / Ongoing / Completed)
- Team roles: owner, admin, member. Invite by email (existing users join at once, new users join when they sign up)
- Tasks: assignee, deadline, priority, status, search, filters, overdue detection
- Expenses: category, estimated vs actual, variance, budget bar, over-budget warning (owners and admins)
- Vendors and contacts; materials checklist (needed / purchased)
- Dashboard: days left, task progress, budget used and remaining, spending by category
- Reminders: overdue and due-soon banner, optional browser notifications
- Event summary page, CSV export, print / save as PDF
- Live updates across tabs and devices

## Setup (about 5 minutes)
1. Create a project at https://supabase.com
2. SQL Editor → New query → paste `supabase/migration.sql` → Run
3. Project Settings → API → copy the Project URL and anon public key into `config.js`
4. Authentication → Providers → Email: turn off "Confirm email" while testing (or confirm via the email link)
5. Open `index.html` in a browser, or run `npx serve .`

## Create members from task assignment
The task form can create a member account, add that member to the event, and assign the task in one step.

1. Install the Supabase CLI and authenticate with your project.
2. Run `supabase functions deploy create-member-and-task --project-ref <your-project-ref>`.
3. In the Supabase dashboard, confirm the function has access to the built-in `SUPABASE_SERVICE_ROLE_KEY`.
4. Create a task, select **Create new member**, and enter the member's name, email, and temporary password.

The member can sign in immediately with the temporary password. Existing users can still be selected directly from the assignee list.

## Member submissions and official reports
- Members can submit expenses with a bill image/PDF and add work-progress updates.
- Admins review submissions, see member progress, and access private bill files.
- The Summary tab generates a recipient-specific letter with budget totals, member progress, expense statements, and a numbered bill appendix ready for print/PDF.

## Deploy
Upload the folder to Netlify, Vercel or GitHub Pages (static site, no build command). Add the site URL under Authentication → URL Configuration.

## Access rules (enforced by RLS in the database)
| Role | Can do |
|---|---|
| owner | everything, including deleting the event |
| admin | edit event, manage team, expenses, vendors, delete tasks and materials |
| member | view and update only assigned tasks; cannot access budgets, expenses, vendors, team, or summaries |

## Known limitations
- Reminders run while the app is open. Scheduled emails would need a Supabase Edge Function plus a cron job.
- Invites do not send an email; the invitee signs up with the invited address.
