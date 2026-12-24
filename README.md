# Krikbuzz Live

**Live: <https://13-236-151-30.sslip.io>**

A live cricket match centre. A simulated match with id `demo` is always being played, with a new ball every 2.5 seconds.

Built for Round 2 of India AI Open, Full Stack Developer track.

## Run it

You need Node 22.18 or newer. Nothing else: the dev script brings its own Postgres.

```bash
npm install
npm run dev
```

The API is then at `http://localhost:3000`. Try `http://localhost:3000/api/matches/demo`.

| Command         | What it does                                                      |
| --------------- | ----------------------------------------------------------------- |
| `npm run dev`   | Runs the server with a local database in `.data/`                 |
| `npm test`      | Unit tests, then contract tests against a real temporary Postgres |
| `npm run check` | Lint, type check and all tests, the same as CI                    |

## Test logins (live and local)

| Role  | Email                 | Password          |
| ----- | --------------------- | ----------------- |
| Admin | `admin@krikbuzz.test` | `admin-demo-2026` |
| Fan   | `fan@krikbuzz.test`   | `fan-demo-2026`   |

The admin login is public so that judges can use it. It can start a match and choose the outcome of the next ball, but it cannot stop the demo.

## Settings

`npm run dev` needs none. For anything else, copy `.env.example` to `.env` and fill it in. The server refuses to start if a setting is missing or invalid.

## Feature status

|       | Feature                              | Status               |
| ----- | ------------------------------------ | -------------------- |
| M1    | Sign up, log in, fan and admin roles | Done                 |
| M2    | Sequenced ball feed and scorecard    | API done, UI to come |
| M3    | WebSocket feed with replay           | Done                 |
| M4    | Predictions and leaderboard          | To do                |
| M5    | Fan chat                             | To do                |
| M6    | AI commentary and Ask the match      | To do                |
| M7    | Mobile UI                            | To do                |
| G1    | Two instances with Redis             | Done                 |
| G2    | Innings summary                      | To do                |
| Bonus | Offline scorecard, voice, push       | To do                |

## API so far

| Endpoint                                 | Who       | Notes                                                            |
| ---------------------------------------- | --------- | ---------------------------------------------------------------- |
| `GET /api/health`                        | Anyone    | `{ "status": "ok" }`                                             |
| `GET /api/ready`                         | Anyone    | 503 if the database is down or the demo has stalled              |
| `POST /api/auth/signup`                  | Anyone    | `{ email, password, name }`                                      |
| `POST /api/auth/login`                   | Anyone    | `{ email, password }`                                            |
| `GET /api/auth/me`                       | Signed in | The current user                                                 |
| `POST /api/auth/logout`                  | Signed in | Ends this session                                                |
| `GET /api/matches`                       | Anyone    | All matches with scores                                          |
| `GET /api/matches/:id`                   | Anyone    | Full scorecard                                                   |
| `GET /api/matches/:id/balls?since=<seq>` | Anyone    | Every ball after `seq`                                           |
| `POST /api/matches/:id/simulate`         | Admin     | Starts a match. Optional `{ "next": "six" }` picks the next ball |

## Live feed

Connect to `/ws?matchId=demo&since=<seq>`. Every message is JSON with a `type`:

| Type    | Meaning                                                                                 |
| ------- | --------------------------------------------------------------------------------------- |
| `ball`  | One delivery, the same shape as in the REST API                                         |
| `hello` | Sent once on connecting. `lastSeq` is the newest ball, `from` is where your feed starts |
| `gap`   | Balls `from` to `to` are too old to replay                                              |

`since` is the last `seq` you have. Use 0 for the current match from its first ball, or leave it out for new balls only. If the connection closes, reconnect with your last `seq`.

To check the feed the way a judge would, with 50 fans and some of them dropping out:

```bash
npm run load-test -- http://localhost:3000
```

## Run the production setup

With Docker installed, this starts two copies of the app behind Caddy, with Postgres and Redis:

```bash
cp deploy/env.example deploy/.env   # then fill it in
docker compose -f deploy/compose.yml up --build
```

## Things worth knowing

- `over` counts completed overs, so ball `2.4` has `over: 2`.
- `since=0` starts at the first ball of the current match, because the demo never ends.
- Balls are kept for 2 hours. If some of the balls asked for are gone, `complete` is `false`.

## AI usage log

This project is built with Claude Code (Claude Opus 5.6). Claude also proposed much of the design, which I reviewed and approved.

| Date         | What the AI did                                                                        |
| ------------ | -------------------------------------------------------------------------------------- |
| 23 to 24 Dec | Analysed the brief, compared hosting options and drafted the build plan                |
| 24 Dec       | Wrote the scoring engine, simulator, database schema, login, match API and their tests |
| 24 Dec       | Wrote the live feed, leader hand-over, load test and container setup                   |

Commits written with AI help carry a `Co-Authored-By: Claude` line.
