# Security Specification — Reclaim Lost & Found Platform

## 1. Data Invariants

1. **User Profile Privacy (PII Isolation)**: `users/{userId}` contains `email` and `photoURL`. Only the authenticated owner (`request.auth.uid == userId`) can read or write their profile. Listing `/users` is denied.
2. **Public Catalog Without PII**: `items/{itemId}` stores only item attributes and reporter display name—never email, phone, or home address. Only `visibility == 'public'` or `reporterId == request.auth.uid` records can be listed.
3. **Private Verification Clues Isolation**: `items/{itemId}/private/{detailId}` is gated via Master Gate `get(/items/$(itemId))` so only the item's `reporterId` can read or update hidden verification facts.
4. **Match Referential & Participant Integrity**: `matches/{matchId}` requires both `lostItemId` and `foundItemId` to exist on create, `lostOwnerId` and `foundOwnerId` to match those items' `reporterId`s, and `request.auth.uid` to be in `participants`. Only `participants` can read, list, or act on a match.
5. **Terminal State Locking**: Once a match reaches `status == 'recovered'` or `status == 'dismissed'`, or an item reaches `status == 'recovered'`, no further updates are permitted.
6. **Recovery Message Scoping**: `matches/{matchId}/messages/{messageId}` checks parent match membership via `get()` and denies messages on dismissed matches. Messages are append-only (no update/delete).
7. **Targeted Notification Anti-Spam**: `notifications/{notificationId}` can only be read/listed by `recipientId == request.auth.uid`. Creating a notification requires the referenced `matchId` to exist and both `senderId` and `recipientId` to belong to that match's `participants`.
8. **Temporal Integrity**: All `createdAt` fields must equal `request.time` on create and remain immutable; all `updatedAt` fields must equal `request.time` on create and update.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Shadow Field Injection on User**: `POST /users/{uid}` with extra field `{ isAdmin: true }` -> DENIED (`hasOnly`).
2. **PII Cross-User Read**: `GET /users/{otherUid}` as signed-in non-owner -> DENIED (`isOwner`).
3. **Unverified Email Write**: `POST /items/{id}` where `email_verified == false` -> DENIED (`isVerifiedUser`).
4. **Identity Spoofing on Item**: `POST /items/{id}` with `reporterId: "victim_uid"` != `request.auth.uid` -> DENIED (`isValidItem`).
5. **Path ID Poisoning**: `POST /items/invalid$id!with*spaces` or 200-char ID -> DENIED (`isValidId`).
6. **Private Clues Snooping**: `GET /items/{itemId}/private/clues` by claimant who is not item reporter -> DENIED (Master Gate `get()`).
7. **Orphaned Match Creation**: `POST /matches/{id}` referencing nonexistent `lostItemId` or `foundItemId` -> DENIED (`exists()`/`get()`).
8. **Match Owner Spoofing**: `POST /matches/{id}` with `foundOwnerId` not matching the found item's `reporterId` -> DENIED.
9. **Terminal State Bypass**: `PATCH /matches/{id}` attempting to revert `status: 'recovered'` back to `'verified'` -> DENIED (Terminal State Lock).
10. **Value Poisoning on Whitelisted Key**: `PATCH /matches/{id}` updating `handoffLocation` to a 5,000-character string or boolean -> DENIED (`isValidMatch` wraps update).
11. **Client Timestamp Forgery**: `POST /matches/{id}/messages/{msgId}` with backdated `createdAt` != `request.time` -> DENIED.
12. **Arbitrary Notification Spam**: `POST /notifications/{id}` targeting a user who is not a participant of `matchId` -> DENIED.
