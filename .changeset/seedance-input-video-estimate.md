---
'@modelschemas/rate-card': patch
---

Seedance 2.x cards estimate `usage.input_video` from the request: false when `content` has no `video_url` part. A boolean input may carry an estimate, and a count input's `itemType` counts only objects of that `type`. Model row shape 15 records those two fields.
