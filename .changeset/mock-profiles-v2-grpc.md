---
'@signalapp/mock-server': minor
---

Add the gRPC `Profile/SetProfile`, `Profile/GetProfile`, `Profile/SetV1Avatar` and `ProfileAnonymous/GetProfile` handlers. Store v2 profile data per version, and delete it on `PUT /v1/profile`. Add `Server.saveProfileVersion()`, which stores a profile version without making it current
