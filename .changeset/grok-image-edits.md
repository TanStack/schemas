---
'@modelschemas/client': patch
'@modelschemas/rate-card': patch
---

A rate-card `count` input treats one object as 1 and null as 0, so an xAI image edit can count `image` or `images`. Grok Imagine cards add the models-page per-input-image fee, and `quality: auto` bills medium when source images are present.
