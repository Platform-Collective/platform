# Token secret for development and self hosting

The development Compose stack supplies an explicit development-only value in `dev/.env`. Override `SECRET` in your environment to use a different non-empty value. Use the same value in every local launch and `run-local` command that connects to that stack, and in `HULY_TOKEN_SECRET` for hulylake or `STREAM_SERVER_SECRET` for stream when they run separately.

For deployment, choose a unique, non-empty value. Set it consistently for every service, including rekoni, preview and link-preview. Do not copy the development value or the old publicly known default into a deployment. If an installation previously relied on the implicit default, selecting a new value rotates the key and invalidates existing sessions. Restart all token issuers and verifiers together after a change.
