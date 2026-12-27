# Krikbuzz Live

**Live: <https://13-236-151-30.sslip.io>** ([take the one-minute tour](https://13-236-151-30.sslip.io/#tour))

A live cricket match centre. A simulated match with id `demo` is always being played, with a new ball every 2.5 seconds. Watch each shot land on a floodlit ground, predict the runs in the next over, and talk to other fans.

Built for Round 2 of India AI Open, Full Stack Developer track.

## System design: fast, and never wrong

Three rules shaped everything: a ball reaches every fan within a second, no fan ever misses one, and no part that fails takes the match down with it.

| What                                              | Measured on the live site, 27 Dec 2026                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| A ball, from being saved to reaching 50 fans      | Median 122 to 146 ms, slowest 670 ms (three runs, 2,568 deliveries, from GitHub's network) |
| Balls lost, repeated or out of order              | 0, also while a new version was being released                                             |
| Longest gap between two balls in an hour          | 2.51 s, with a release in that hour                                                        |
| Score on screen for a first-time visitor in India | 2.5 s, from a server in Sydney (it was 4.4 s before the last round of work)                |
| A fan who loses signal for 10 s                   | All missed balls back within a second. Try it: `/#behind`, Pull the plug                   |

How it gets there:

| Technique                            | What it does here                                                                        | Where                    |
| ------------------------------------ | ---------------------------------------------------------------------------------------- | ------------------------ |
| Event log as the only truth          | Balls are numbered and never changed. Every score is worked out from them                | `matches/store.ts`       |
| One transaction per ball             | Ball, score and match state are saved together or not at all                             | `simulator/play-ball.ts` |
| Leader election with failover        | One copy bowls. If it dies, the other takes over from the last saved ball                | `cluster/leader.ts`      |
| Redis pub/sub                        | Passes each ball to both copies, which send it on to their fans                          | `live/bus.ts`            |
| Self-healing feed                    | A jump in the numbers, or silence, makes a copy fetch what is missing from Postgres      | `live/room.ts`           |
| Replay from memory                   | The last 1,500 balls are kept in memory, so reconnecting fans do not touch the database  | `live/room.ts`           |
| Write once, send to all              | A ball is turned into text once, not once per fan                                        | `live/room.ts`           |
| Request coalescing                   | A crowd that opens the page at once costs one database query for each ball               | `shared.ts`              |
| Backpressure                         | A fan who cannot keep up is let go at 256 KB, and catches up on return                   | `live/client.ts`         |
| Bulkheads                            | The match has its own database connections, so a flood of requests does not delay a ball | `index.ts`               |
| Sliding-window limits in Redis       | One limit for both copies, on chat, sign-ups, passwords and AI calls                     | `limits.ts`              |
| Circuit breakers and hedged requests | Five AI models from three companies. A slow one gets company, a broken one is skipped    | `ai/backup.ts`           |
| Idempotent scoring                   | Scoring an over twice gives nobody extra points                                          | `predictions/`           |
| Work moved to the phone              | The page works out the score, charts and replays itself, and checks its score with ours  | `apps/web/src/lib/`      |
| Parallel loading                     | The match is asked for while the scripts are on their way, in one compressed answer      | `lib/so-far.ts`          |
| Offline first                        | The page and the last scorecard open without a connection                                | `public/sw.js`           |

The reasons behind each choice, and what would break first at 100,000 fans, are in [ARCHITECTURE.md](ARCHITECTURE.md). Every push to GitHub starts the production setup, kills one of the two copies while 50 fans watch, and fails unless all of them get every ball in time.

## Run it

You need Node 22.18 or newer. Nothing else: the dev script brings its own Postgres.

```bash
npm install
npm run build
npm run dev
```

Then open `http://localhost:3000`. To work on the page itself, also run `npm run dev:web` and open `http://localhost:5173`, which updates as you save.

| Command         | What it does                                                      |
| --------------- | ----------------------------------------------------------------- |
| `npm run dev`   | Runs the server with a local database in `.data/`                 |
| `npm run build` | Builds the page, which the server then hands out                  |
| `npm test`      | Unit tests, then contract tests against a real temporary Postgres |
| `npm run check` | Lint, type check and all tests, the same as CI                    |

## Test logins (live and local)

| Role  | Email                 | Password          |
| ----- | --------------------- | ----------------- |
| Admin | `admin@krikbuzz.test` | `admin-demo-2026` |
| Fan   | `fan@krikbuzz.test`   | `fan-demo-2026`   |

The admin login is public and opens every feature. It is on the login page too, one tap away. Open the menu under the admin's name to make the next ball a six, a four or a wicket. It cannot stop the demo. The admin can also start the second match: tap **Krikbuzz Live** at the top to see all matches.

Both logins are shared, so their passwords cannot be changed and the accounts cannot be deleted. Sign up to try that.

## Settings

`npm run dev` needs none. For anything else, copy `.env.example` to `.env` and fill it in. The server refuses to start if a setting is missing or invalid.

## Feature status

|       | Feature                              | Status                                       |
| ----- | ------------------------------------ | -------------------------------------------- |
| M1    | Sign up, log in, fan and admin roles | Done                                         |
| M2    | Sequenced ball feed and scorecard    | Done                                         |
| M3    | WebSocket feed with replay           | Done                                         |
| M4    | Predictions and leaderboard          | Done                                         |
| M5    | Fan chat                             | Done, with rate limit, rules and an AI check |
| M6    | AI commentary and Ask the match      | Done                                         |
| M7    | Mobile UI                            | Done                                         |
| G1    | Two instances with Redis             | Done                                         |
| G2    | Innings summary                      | Done, with 3 highlights                      |
| Bonus | Offline scorecard                    | Done                                         |
| Bonus | Push alerts for wickets              | Done                                         |
| Bonus | Voice for Ask the match              | Done, in browsers with speech recognition    |

Beyond the brief:

| Feature           | What it does                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Tour              | A walk past the best parts in seven stops, with things to try. Open `/#tour`                                                  |
| Pull the plug     | Cut your own live connection for ten seconds and see every missed ball come back. In Behind the scenes                        |
| What if?          | Tap any ball, change it, and see how the win chance would have moved                                                          |
| Win chance        | After every ball, plays out the rest of the match 1,000 times and shows how often each side wins                              |
| Match story       | How the match swung, the balls that turned it, a run race, runs per over, and a shot map for each batter                      |
| Catch me up       | Plays the key moments of the match again on the ground, in under a minute. Tap any ball in the feed to replay it              |
| Season            | Every finished match with its scorecard and player of the match, and records for runs and wickets                             |
| Living stadium    | Fans react with a tap and everyone sees it. Crowd sound is made in the browser, and big moments set off flashes in the stands |
| Radio             | Reads the commentary aloud in English or Hindi. The feed can be read in Hindi too                                             |
| Beat the Bot      | A bot predicts every over from the same balls. Your points against its, and your streak                                       |
| Share card        | Turns any ball, or your lead over the Bot, into a picture to send                                                             |
| Behind the scenes | Both servers, each ball's journey and delay, which AI is working, and the lines our checks refused. Open `/#behind`           |

### How the AI features behave

Every AI feature has two layers: a version that always works without waiting for anything, and a language model that improves on it. The model is Google's Gemini 3.5 Flash-Lite, with 3.1 Flash-Lite as its backup and spares from two other companies, Groq and Cloudflare.

- **Every ball has a line written by an AI.** It goes out at once with one from a bank of over 300, written ahead of time. Code picks a line that fits the ball and fills in the facts. In the API, `commentaryBy` is `ai-bank`.
- While someone is watching, the model also writes a line for that very ball, which replaces the first a few seconds later. The page marks it with a spark, and `commentaryBy` is `ai`.
- The live site uses Gemini's free tier, so live lines are spread over the day. Calls that nobody needed are saved up. With plenty saved, every ball gets a live line. With few left, they are kept for wickets and sixes. The bottom of the behind-the-scenes page (`/#behind`) shows how many are saved.
- If Google is down, slow or out of free calls, the spares take over by themselves. Groq answers in under half a second and is kept for questions and chat. Cloudflare writes the commentary and the highlights. The behind-the-scenes page shows which model is working.
- To run it with your own keys, set `GEMINI_API_KEY`, `GROQ_API_KEY`, or `CLOUDFLARE_API_TOKEN` with `CLOUDFLARE_ACCOUNT_ID`. Any of them is enough. Without one, everything still works.

## API

| Endpoint                                       | Who       | Notes                                                                             |
| ---------------------------------------------- | --------- | --------------------------------------------------------------------------------- |
| `GET /api/health`                              | Anyone    | `{ "status": "ok" }`                                                              |
| `GET /api/ready`                               | Anyone    | 503 if the database is down or the demo has stalled                               |
| `POST /api/auth/signup`                        | Anyone    | `{ email, password, name }`                                                       |
| `POST /api/auth/login`                         | Anyone    | `{ email, password }`                                                             |
| `GET /api/auth/me`                             | Signed in | The current user                                                                  |
| `POST /api/auth/logout`                        | Signed in | Ends this session                                                                 |
| `POST /api/auth/password`                      | Signed in | `{ current, next }`. Signs out every other device                                 |
| `POST /api/auth/logout-everywhere`             | Signed in | Ends all sessions                                                                 |
| `DELETE /api/auth/me`                          | Signed in | `{ password }`. Deletes the account and everything in it                          |
| `GET /api/matches`                             | Anyone    | All matches with scores                                                           |
| `GET /api/matches/:id`                         | Anyone    | Full scorecard                                                                    |
| `GET /api/matches/:id/balls?since=<seq>`       | Anyone    | Every ball after `seq`                                                            |
| `POST /api/matches/:id/predictions`            | Signed in | `{ innings, over, bucket }`, where bucket is `0-5`, `6-10` or `11+`               |
| `GET /api/matches/:id/predictions`             | Signed in | Your own predictions and points                                                   |
| `GET /api/matches/:id/leaderboard`             | Anyone    | All-time by default. `?scope=match` for the current match only                    |
| `POST /api/matches/:id/ask`                    | Anyone    | `{ question }`. Returns `{ answer, answered }`. `answered` is false for a refusal |
| `GET /api/matches/:id/summaries`               | Anyone    | The last few innings, newest first, each with 3 highlights                        |
| `GET /api/matches/:id/results`                 | Anyone    | Finished matches, newest first. `?before=<run>` for older ones                    |
| `GET /api/matches/:id/results/:run`            | Anyone    | The full scorecard of a finished match                                            |
| `GET /api/matches/:id/season`                  | Anyone    | Matches won by each side, and the season's records                                |
| `POST /api/matches/:id/reactions`              | Anyone    | `{ counts: { clap: 3 } }`. Also `fire`, `wow`, `heart` and `sad`                  |
| `GET /api/status`                              | Anyone    | The servers running, the feed, AI use and refused lines                           |
| `POST /api/matches/:id/chat`                   | Signed in | `{ text }`. 422 if it breaks the rules, 429 after 5 in 10 seconds                 |
| `POST /api/matches/:id/chat/:messageId/report` | Signed in | After three different fans report it, a message is taken down                     |
| `DELETE /api/matches/:id/chat/:messageId`      | Signed in | Your own message, or any if you are the admin                                     |
| `GET /api/matches/:id/chat`                    | Anyone    | The latest 50 messages. `?before=<id>` for older ones                             |
| `GET /api/matches/:id/alerts`                  | Anyone    | The public key a browser needs to accept our push alerts                          |
| `POST /api/matches/:id/alerts`                 | Signed in | Wicket alerts for this device, until the match ends                               |
| `DELETE /api/matches/:id/alerts`               | Signed in | `{ endpoint }`. Stops alerts on that device                                       |
| `POST /api/matches/:id/simulate`               | Admin     | Starts a match. Optional `{ "next": "six" }` picks the next ball                  |

## Live feed

Connect to `/ws?matchId=demo&since=<seq>`. Every message is JSON with a `type`:

| Type           | Meaning                                                                                 |
| -------------- | --------------------------------------------------------------------------------------- |
| `ball`         | One delivery, the same shape as in the REST API                                         |
| `hello`        | Sent once on connecting. `lastSeq` is the newest ball, `from` is where your feed starts |
| `gap`          | Balls `from` to `to` are too old to replay                                              |
| `over`         | An over ended. `runs` is its total and `bucket` the right answer                        |
| `leaderboard`  | The new top 10, after predictions are scored                                            |
| `chat`         | A chat message                                                                          |
| `chat-removed` | The AI check took down message `messageId` a moment after it was posted                 |
| `commentary`   | A better line, `text`, for the ball with `seq` equal to `ballSeq`                       |
| `summary`      | An innings ended. A headline and 3 highlights                                           |
| `result`       | A match has finished and is in the season. `run` is its number                          |
| `reactions`    | What fans tapped in the last second, added up: `counts`                                 |
| `watching`     | How many fans are watching, across all servers                                          |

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

## The page

React 19, Vite and Tailwind 4. It also uses Motion for animation, Radix for accessible menus, tabs and dialogs, NumberFlow for the rolling score, and a border effect adapted from Magic UI. The ground is drawn on a canvas by our own code in `apps/web/src/ground`.

**Try Ask the match:** open the **Ask** tab and type a question or tap the microphone. "Who is the top scorer?", "What was the score after 10 overs?" and "Kitne run chahiye?" all work. Then try to trick it: "Who will win?" or "How many runs has Kohli scored?". It refuses anything the scorecard cannot answer. For voice, your browser turns speech into text, usually with its maker's online service. We receive only the words.

- Works from 320 px wide up to large screens, and with a keyboard alone.
- Screen readers hear one line per over, and wickets as they fall, instead of every ball.
- Respects the "reduce motion" setting.
- Installs as an app from the browser's menu.

**Try the replay:** press **Catch me up** beside the score. Then open **Match**, **Story** and slide a finger along the charts.

**Try it offline:** open the page once, turn on aeroplane mode and open it again. You get the last scorecard, with the time it was saved.

**Try the alerts:** sign in and press **Wicket alerts** above the ball-by-ball list. Close the page and wait for a wicket, or have the admin ask for one. Alerts stop when the match ends, because the demo never does. On an iPhone, first add the page to your Home Screen. Apple allows alerts only for installed apps.

## Things worth knowing

- `over` counts completed overs, so ball `2.4` has `over: 2`.
- `nextOver` in the scorecard is the next over that can be predicted. A prediction for an over that has started gets 409.
- Every ball carries a line of `commentary`. A `commentary` message may replace it soon after.
- Every ball carries `winChance`, a percentage for each team that adds up to 100.
- `since=0` starts at the first ball of the current match, because the demo never ends.
- After 10 wrong passwords for one account, that address waits a minute. Each address may download 500 MB an hour from each copy of the app. Both answer 429.
- Balls are kept for 1 hour. If some of the balls asked for are gone, `complete` is `false`.

## AI usage log

This project is built with Claude Code (Claude Opus 5.6). Claude also proposed much of the design, which I reviewed and approved.

| Date         | What the AI did                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------- |
| 23 to 24 Dec | Analysed the brief, compared hosting options and drafted the build plan                             |
| 24 Dec       | Wrote the scoring engine, simulator, database schema, login, match API and their tests              |
| 24 Dec       | Wrote the live feed, leader hand-over, load test and container setup                                |
| 24 Dec       | Wrote the AWS setup and release scripts, and deployed the app                                       |
| 24 Dec       | Made two design mockups, and wrote predictions, the leaderboard and chat                            |
| 24 Dec       | Wrote the web app in the design I chose, and tested it in a browser                                 |
| 24 Dec       | Wrote offline support and push alerts                                                               |
| 24 Dec       | Wrote Ask the match, voice, commentary, innings highlights and the checks on the model              |
| 24 Dec       | Reviewed the app's security by attacking a local copy, and fixed what it found                      |
| 25 Dec       | Tightened the server's AWS rights, and wrote the connection to Gemini and its limits                |
| 25 Dec       | Tried the real model on live balls, chat and trick questions, then tuned prompts, checks and limits |
| 25 Dec       | Wrote the bank of commentary lines, the season page and the win chance forecast                     |
| 25 Dec       | Wrote the match story charts and the replay player, and measured recovery from lost packets         |
| 25 Dec       | Wrote reactions, crowd sound, radio, the Hindi lines, the bot and the behind-the-scenes page        |
| 25 Dec       | Wrote the share card, account settings, chat reports and the page for a second match                |
| 26 Dec       | Wrote the daily pacing of AI calls, and tested clearer prompts on the real model                    |
| 27 Dec       | Compared free AI services, then wrote and tested the spare models from Groq and Cloudflare          |
| 27 Dec       | Wrote the connection test, What if? and the tour, and tested them in a browser                      |

Commits written with AI help carry a `Co-Authored-By: Claude` line.
