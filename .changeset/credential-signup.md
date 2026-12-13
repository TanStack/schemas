---
'@modelschemas/client': patch
---

`GET /v1/providers/{provider}/credentials` replaces `signupUrl` with `signup` (`CredentialSignup` or null): how an agent creates the account. `staleCredentials` counts a stale signup the same way as a method. See docs/api-changes.md.
