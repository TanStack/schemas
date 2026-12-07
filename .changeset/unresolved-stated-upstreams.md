---
'@modelschemas/client': patch
---

`completeness` on `GET /v1/status` gains `unresolvedStatedUpstreams`: live models that state an upstream whose namespace names a catalogued provider and whose link is null. Not part of `score`. See docs/api-changes.md.
