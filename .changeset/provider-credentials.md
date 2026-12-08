---
'@modelschemas/client': patch
---

`GET /v1/providers/{provider}/credentials` records how an agent obtains that provider's API key. A known provider with no record returns `recorded: false`. `GET /v1/status` adds optional `staleCredentials` when a method is older than 90 days.
