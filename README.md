# Rangeview tool count

Phone app the shop crews use to count Rangeview's tools, plus an office view.

- `index.html`, `app.js`, `config.js`: the app (served by GitHub Pages)
- `schema.sql`: database setup for Supabase (run once in the SQL editor)

The Supabase anon key in `config.js` is public by design. The database rules in `schema.sql` decide what each login can do. No passwords, PINs or tool data are stored in this repository.
