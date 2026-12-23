# Room Raiders AR — Security Spec

## Data Invariants
1. Every document write requires a verified Google Auth user (`request.auth != null && request.auth.token.email_verified == true`).
2. `userProfiles/{uid}` is strictly owner-read and owner-write (`request.auth.uid == uid`). No PII (email, phone) is stored in `/rooms`.
3. `rooms/{roomCode}` requires a 4-character alphanumeric code excluding `O/0/I/1`. Only the creator becomes `hostUid` (immutable). A distinct second player can claim `guestUid` only once when it is `""` and `status == 'waiting'`.
4. Only `hostUid` or `guestUid` can read/write `rooms/{roomCode}/players` or `rooms/{roomCode}/events`.
5. Each player may only create or update their OWN `players/{uid}` document.
6. `events/{eventId}` is append-only (`update`/`delete` denied); `fromUid` must equal `request.auth.uid`, and `damage` is restricted to `[0, 15, 25, 50]`.
7. Once `status == 'finished'`, room status updates are locked against arbitrary overwrites (only rematch transition by host is allowed? Even safer: rematch creates a fresh room code so `finished` is strictly terminal!).

## Dirty Dozen Payloads (All Must Deny)
1. Unauthenticated read/write to `/rooms/AB23`.
2. Unverified token creating `/userProfiles/u1`.
3. User A updating `/userProfiles/userB`.
4. Creating a room with `roomCode: "00OO"` or `"TOOLONG"`.
5. Creating a room with `hostUid` spoofed to another player's UID.
6. Injecting shadow field `isAdmin: true` into `/rooms/AB23`.
7. Guest overwriting an already-claimed `guestUid`.
8. Non-participant third user reading `/rooms/AB23/players/hostUid`.
9. Player A updating Player B's `hp` inside `/rooms/AB23/players/playerB`.
10. Shooter creating a hit event with `damage: 9999` or spoofed `fromUid`.
11. Modifying or deleting an existing `/rooms/AB23/events/e1`.
12. Listing all rooms without matching `hostUid` or `guestUid`.
