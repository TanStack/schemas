---
'@modelschemas/rate-card': patch
---

An input `estimate` may evaluate to zero (a request with no input images). A negative estimate still refuses, and so does a price of zero.
