# Architecture

This describes what is built today. It grows with each step.

```
  Client
    |  HTTPS  /api/*
    v
  Fastify server
    |-- access control    one hook, closed by default
    |-- auth, matches     routes
    |-- simulator         one ball every 2.5 s
    v
  Postgres                source of truth
```

| Folder            | Job                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------- |
| `packages/engine` | Cricket rules and the ball simulator. Pure functions: no clock, network or database |
| `apps/server`     | API, database access, and the loop that plays each ball                             |

## Data model

- **`users`, `sessions`**: a session row holds a hash of the token, never the token.
- **`teams`, `players`**: all invented, so an AI model cannot mix in real-world statistics.
- **`matches`**: one row per match, with `last_seq` and the over being bowled.
- **`balls`**: one row per ball, keyed by `(match_id, seq)`.

The database enforces the rules it can: unique emails, unique sequence numbers, valid run and wicket combinations, and links to real players.

## Key decisions

### Balls are the only source of truth

The scorecard is never stored. It is worked out by replaying balls through `applyDelivery`. A stored scorecard could drift from its balls; this one cannot. Replaying a whole match takes about 13 ms, and each server remembers its latest result so it usually replays only the newest ball.

### One transaction per ball

`playNextBall` locks the match row, takes `last_seq + 1`, stores the ball, updates the match and commits. If any part fails, nothing is saved. Two servers doing this at once take turns, so there are no gaps or duplicates.

### Repeatable, but not guessable

Each ball's randomness is seeded by `HMAC(secret, match, run, seq)`. A retry, or another server taking over, bowls the same ball. The code is public, so without the secret in the seed a fan could calculate the next over and win every prediction.

### Sessions instead of JWTs

Every request has to check the user's current role in the database anyway, because a role inside a token stays valid after it is taken away. With that lookup needed, a JWT saves nothing, and a session can also be ended at once. The cost is one indexed query per signed-in request.

### Access is declared, not coded

Each route states `access: 'public' | 'user' | 'admin'`, and one hook enforces it. A route that leaves it out stops the server from starting.

### Password hashing takes turns

Argon2id is slow on purpose. Only two hashes run at once, so a burst of signups cannot use all the CPU and hold up the match. With 50 signups at the same moment on a laptop, balls stayed within 2 ms of schedule.

## Trade-offs

- **The match cannot pause.** The brief asks for a ball at least every 3 seconds, so there is no break between overs or innings.
- **Balls are kept for 2 hours.** The demo produces about 34,500 a day. A fan who is away longer is told the replay is incomplete.
- **Signup reveals that an email is taken.** Hiding it needs email verification, which the required API does not allow for. Login does not reveal it.
- **Rate limits are per server for now.** They move to Redis with the second instance.

## How it is tested

- **Engine:** 400 simulated matches are recounted separately from their balls and compared with the scorecard. The rules were also broken on purpose, one at a time, to confirm that a test fails each time.
- **Contract:** the real server against a real Postgres, including 10 signups for one email at once, 25 servers bowling at once, and a database failure halfway through a ball.
- **By hand:** a hard kill and restart, a clean shutdown, and a database outage.
