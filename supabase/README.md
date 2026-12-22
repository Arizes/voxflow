# Set up Google sign-in and sync

Allow about five minutes if your Google Cloud project and OAuth consent screen are ready. Creating a project or getting Google approval can take longer.

1. Create a free project in the [Supabase dashboard](https://supabase.com/dashboard). Open **SQL Editor**, paste [schema.sql](schema.sql) and run it. You can rerun it without clearing existing records.
2. Under **Authentication → Providers → Google**, copy the callback URL. In [Google Auth Platform](https://console.cloud.google.com/auth/clients), configure the app name and audience, then create a **Web application** OAuth client. Add the Supabase callback URL to **Authorized redirect URIs**. Add your account as a test user if the OAuth app is in testing.
3. Paste the Google client ID and secret into the Supabase Google provider settings, enable Google and save. Follow the [Supabase Google guide](https://supabase.com/docs/guides/auth/social-login/auth-google) if you need to configure scopes.
4. Under **Authentication → URL Configuration**, allow the exact app return URLs used by your desktop and mobile builds. These differ from the Google callback URL. See [native app redirects](https://supabase.com/docs/guides/auth/native-mobile-deep-linking).
5. Open **Connect** in Supabase and copy the project URL and publishable key (or legacy anonymous key). In each VoxFlow build with sync support, paste both into the account sync settings, then sign in with the same Google account. Never put a Google client secret, Supabase secret or service-role key in the apps.
6. Add a dictionary entry on one device and sync both. Confirm it appears on the other device. Sign in with another account to check that the entry stays private.

## Client contract

[Row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security) restricts access to each signed-in user's records. The SQL editor runs with elevated privileges, so use an authenticated client to check isolation.

- Use stable text IDs and upsert dictionary entries, snippets and history on `user_id,id`. Mark removed dictionary entries and snippets with `deleted=true` so other devices can apply deletions. A deleted history row keeps only its ID and time: its text is erased and `platform` is set to `deleted`.
- Set `updated_at` on edits. Upsert preferences on `user_id` and daily totals on `user_id,day`.
- Send only explicitly selected, nonsecret preferences. Keep provider keys and server tokens on the device. The schema rejects common credential field names in `settings_sync`, but arbitrary JSON can still contain secrets. Avoid serializing the entire settings object.
- History contains both raw and polished speech. Leave history sync off unless you want those transcripts stored in Supabase.
