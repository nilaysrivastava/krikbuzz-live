# Architecture

How the app is built, and why. The goal is simple to say: every ball reaches every fan within a second, nobody misses one, and nothing that fails can stop the match.

```
     Fans: the page, HTTPS /api/*  and  WebSocket /ws
                              |
                            Caddy
                      ________|________
                     |                 |
                  App A              App B        same code, both serve fans
              (leader: bowls)      (standby)
                     |    \_______/    |
                     |      Redis      |          passes each ball to both copies
                     |_________________|
                              |
                          Postgres                source of truth, and the leader lock
```

| Folder            | Job                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------- |
| `packages/engine` | Cricket rules and the ball simulator. Pure functions: no clock, network or database |
| `apps/server`     | API, database access, the loop that plays each ball, and serving the page           |
| `apps/web`        | The page fans see. Uses the same engine as the server                               |

## Data model

- **`users`, `sessions`**: a session row holds a hash of the token, never the token.
- **`teams`, `players`**: all invented, so an AI model cannot mix in real-world statistics.
- **`matches`**: one row per match, with `last_seq` and the over being bowled.
- **`balls`**: one row per ball, keyed by `(match_id, seq)`.
- **`predictions`**: one row per fan per over, which starts open and ends scored or void.
- **`chat_messages`**: only messages that passed moderation.
- **`chat_reports`**: who reported which message. One fan counts once.
- **`commentary`**: lines the model wrote for one ball. Cleared together with the ball.
- **`innings_summaries`**: a headline and three highlights per innings.
- **`finished_matches`, `player_figures`**: the final scorecard of every match, and what each player did in it. Kept for good.
- **`refused_lines`**: sentences from the model that our checks stopped, kept for 7 days.
- **`ai_usage`**: calls, tokens and cost per day and feature. This is what the spending limit reads.
- **`wicket_alerts`**: one row per device that asked for alerts, for one match.

The database enforces the rules it can: unique emails, unique sequence numbers, valid run and wicket combinations, and links to real players.

## Key decisions

### Balls are the only source of truth

While a match is on, its scorecard is never stored. It is worked out by replaying balls through `applyDelivery`. A stored scorecard could drift from its balls; this one cannot. Replaying a whole match takes about 13 ms, and each server remembers its latest result so it usually replays only the newest ball.

Balls are cleared after an hour, so a finished match is copied once: its scorecard, and each player's figures for the season's records. The copy is safe because the score of a finished match can no longer change. Before it is saved, the total is compared with the one stored with the last ball. The leader looks for finished matches that are not kept yet, instead of being told about them, so one that ended during a crash is not lost.

### One transaction per ball

`playNextBall` locks the match row, takes `last_seq + 1`, stores the ball, updates the match and commits. If any part fails, nothing is saved. Two servers doing this at once take turns, so there are no gaps or duplicates.

### Repeatable, but not guessable

Each ball's randomness is seeded by `HMAC(secret, match, run, seq)`. A retry, or another server taking over, bowls the same ball. The code is public, so without the secret in the seed a fan could calculate the next over and win every prediction.

### The live feed: fast through Redis, correct through Postgres

After a ball is saved, the leader publishes it on Redis and each copy of the app sends it to its own fans.

Redis pub/sub can lose messages, so it is never trusted to be complete. Each copy keeps recent balls in strict order and checks that `seq` rises by exactly one. If it jumps, the missing balls are read from Postgres before anything newer is sent. If Redis is down, each copy checks Postgres twice a second instead, so fans see balls slightly later but never miss one.

### How a returning fan catches up

1. The fan reconnects with the last `seq` they have.
2. Older balls come from Postgres in pages, and recent ones from memory.
3. The last stored ball is sent and the fan is switched to live in one step with no waiting in it. JavaScript runs one thing at a time, so no ball can arrive in between.

Doing it the other way, going live first, can deliver balls out of order. Leaving a pause between the steps can lose one. A test places a ball at every possible moment of joining to prove neither happens.

Anyone can test this. "Pull the plug" in Behind the scenes closes the page's own WebSocket for ten seconds and blocks every way back (`cut` in `connection.ts`). It then counts what the replay brings: how many balls were missed, how many came, whether any came twice or out of order. At the end it asks the ordinary API for the same balls and compares the two lists, so the feed is not its own judge.

### One leader, chosen by Postgres

Only one copy bowls. It holds a Postgres advisory lock, which belongs to its database connection. If that copy dies, the connection closes, Postgres frees the lock, and the other copy takes over within 250 ms. There is no timeout to tune. Even if two copies bowled at once, the row lock would still keep the balls correct.

### A lost packet costs half a second, not a whole one

Balls are 2.5 seconds apart, which is an awkward rhythm for TCP. If a ball's packet is lost and nothing follows it, neither side notices until a timer runs out. So 0.1 seconds after each ball the server sends an empty WebSocket frame, which clients ignore. It arrives after a gap, and the phone's own TCP reports the gap at once.

We measured this on a test machine with 1% of packets lost and the delay between India and Sydney, half the fans with the extra frame and half without. A lost ball arrived after about 0.52 seconds with it, and 0.63 to 0.74 without. Of 10,500 deliveries each, 3 took over 0.7 seconds with it, and 16 without.

### One slow phone cannot hurt everyone

Messages wait in memory for fans who read slowly. Past 256 KB, about ten minutes of balls, the fan is disconnected, and gets everything they missed when they reconnect.

### Predictions lock at the exact ball

A prediction is stored by one SQL statement that also checks the over has not started. It takes a shared lock on the match row, which conflicts with the lock used to bowl. So a prediction and the first ball of its over can never overlap: whichever comes second waits, then sees the result of the first. A unique constraint allows one prediction per fan per over, however many requests arrive together.

### Scoring can be repeated safely

When an over ends, the leader scores every open prediction up to that point. Each over is one statement that touches only open rows, so doing it twice changes nothing. If the leader crashes first, the next over's scoring picks up what was missed. An over that is never bowled, because the innings ended early, is void.

The leaderboard is added up from scored predictions on every read. A stored running total would be faster, but it is the kind of number that drifts after a retry.

### Chat: count first, then judge

A message uses up the sender's allowance the moment it arrives, before moderation. If moderation came first and took a second or two, six quick messages would be spread over more than ten seconds and the limit would never trigger. The count is kept in Redis by a script that runs as one step, so two servers cannot both allow the fifth message.

Rules then block abuse in English and Hindi, including common disguises. They look at who an insult is aimed at, so "stupid shot" is allowed and "you are stupid" is not.

Chat and balls do not wait for each other. A new message locks its match row very lightly, and the simulator uses a lock that allows it.

### The model never supplies a fact

Every AI feature is built the same way. Code owns the facts, the model owns only the wording or the choice, and code checks the result before a fan sees it.

| Feature       | The model gets                | The model gives back     | Without a model                 |
| ------------- | ----------------------------- | ------------------------ | ------------------------------- |
| Commentary    | One ball, with no names in it | A sentence with gaps     | A line from the bank, see below |
| Ask the match | The question and a topic list | Which topic it is        | Rules that read common wording  |
| Summary       | Three sentences with gaps     | The same three, reworded | The original sentences          |
| Moderation    | One message                   | Abuse or not             | Rules                           |

A gap looks like `{batter}` or `{runs}`. Code fills it in afterwards. So if a reply contains a digit, a number word or a name, the model wrote a fact by itself and the line is thrown away. We do not try to judge whether that fact happens to be right. Commentary is also checked against the ball: a line may say "six" only if it was one. It may not name a shot or a delivery, such as a sweep or a yorker, because the ball's data does not say which it was.

### Every ball has a line an AI wrote

The free tier does not allow a call for every ball, and a call takes longer than a fan should wait. So there are two sources of commentary.

1. **The bank:** over 300 lines written by an AI ahead of time, all with gaps. Code picks one that fits, fills in the facts and sends it out with the ball. A line is not used again until the others of its kind have had their turn.
2. **Live:** while someone is watching, the model also writes a line for that very ball, which replaces the first a few seconds later. The page marks these with a spark.

Both pass the same check, on the ball they are used for. A bank line about pace is passed over when a spinner is bowling.

### The win chance is counted, not guessed

After every ball, the server plays out the rest of the match 1,000 times and counts who wins. No language model is involved. It is stored with the ball, so replays, charts and the offline page have it too.

The real simulator tracks every player's figures, which is too slow to run 1,000 times. `forecast.ts` is a stripped-down copy that uses the same odds and takes about 20 ms. Two copies of the same rules can drift apart, so tests compare their results.

We checked it against 406 full matches, asking every four overs. When it said about 25%, that side won 24% of the time. At 74% it was 74%, and at 85% it was 84%. The largest difference in any group was 4 points.

**What if?** uses the same function in the browser. The page rebuilds the match up to the ball before, applies the changed ball with the same engine, and plays out the rest 1,000 times. The seed is the ball's number, as on the server, so a ball left unchanged gives exactly the figure the server sent. A test compares them. It costs the server nothing.

### Ask the match looks things up, it does not generate answers

A question passes through three steps.

1. **Understand.** Code finds the player, team, innings and over. Rules then match the remaining words to one of 33 topics. Every word must be accounted for, so "top scorer among left-handers" is not mistaken for "top scorer". If the rules are unsure, the model may pick a topic instead.
2. **Look up.** Each topic is one small function over the stored balls.
3. **Answer or refuse.** The function writes the sentence. If no topic fits, or the question names somebody who is not playing, it refuses.

The worst a confused or manipulated model can do is pick the wrong topic. The answer would still be true, and it always says what it is about. It cannot show a fan its own words, because there is no path for them.

We chose this over giving the model the scorecard and asking it to answer. That needs less code and handles more questions, but a model can misread a table and state a wrong number with confidence.

### Nothing waits for the model

- A ball goes out with a line from the bank. One written live follows as its own message.
- A fan sees their own chat message at once, marked as being checked. Others see it after the check.
- A chat message waits up to 2.5 seconds for a verdict, which usually takes one or two. If abuse is found later than that, the message is taken down.
- Only a fan's first two messages in ten seconds wait that long. The others wait one second. Otherwise six slow messages in a row would outlast the ten seconds of the rate limit and never reach it.
- The rules' "no" is final. The model can block more messages, never allow more.
- There are five models from three companies, asked in order. The next is asked when one fails or is slow: after 0.9 seconds if a fan is waiting, and after 3 if not. The first good answer wins.
- A model that fails or is late three times in a row is skipped for a minute. If a provider says we ask too often, we skip its model for as long as it says. If no model is left, that kind of work rests for at least 30 seconds and uses its version written in code. Background work and fans who are waiting are counted apart, so commentary without a model does not switch off questions.
- If the provider refuses to read a chat message because of what it says, that counts as abuse. A refusal is not a failure, so nobody can switch the model off by sending vile messages.

### No single company can take the AI away

`ai/providers.ts` lists the models in the order we ask them, and `ai/backup.ts` makes them look like one. The features only know the `Model` interface, which has one function.

| Company    | Models                        | Free in a day                        | Used for                                                 |
| ---------- | ----------------------------- | ------------------------------------ | -------------------------------------------------------- |
| Google     | Gemini 3.5 and 3.1 Flash-Lite | 500 calls to each                    | Everything                                               |
| Groq       | GPT-OSS 120B and 20B          | 100 calls to each                    | Only when a fan is waiting                               |
| Cloudflare | Gemma 4 26B                   | 10,000 units, about 900 of our calls | Commentary and highlights, and last in line for the rest |

The two spares are good at different things, which we measured with our own prompts and checks on real balls. Groq answers in 0.2 to 0.4 seconds, but its free calls are few and a third of its commentary failed our checks. So its calls are kept for questions and chat. Nine in ten of Cloudflare's lines passed, but it needs about three seconds, which nobody notices in commentary.

Several others did not qualify on 27 Dec 2026. Mistral's free plan no longer includes API calls, Cerebras offers a trial of 30 days, and OpenRouter and SambaNova give 50 and 20 calls a day.

Google has its own way of taking requests (`ai/gemini.ts`). Groq and Cloudflare copied OpenAI's, so they share one file (`ai/chat-completions.ts`). Each is a single web request, so we added no packages.

Fans' words are sent as data, apart from our instructions. No name, email or id goes with them, because on the free tier Google may read what we send and learn from it. Cloudflare says it neither keeps it nor learns from it, and Groq does not keep it unless it is looking into a fault or abuse. The page names all three companies to fans.

### Spending has a ceiling

A ball every 2.5 seconds is about 34,500 a day, so an open-ended bill is a real risk.

- Commentary and innings highlights are requested only while someone is watching or using the API.
- The free tier allows 15 calls a minute, and we use 13. We count on 1,500 calls a day: 1,000 from Google and about 900 from Cloudflare, less a margin because some calls ask two models. Commentary may take 7 of them, and fewer when fans are chatting and asking. So its calls are spaced out, and the three or four balls bowled meanwhile are written together.
- A daily budget of money is shared by both copies through Postgres. Commentary stops at 60% of it, summaries at 80%, and questions and moderation at 100%.
- The day's calls are shared out, as described below.
- A limit on calls per minute is shared through Redis. A feature that finds no room does not wait. It uses its version written in code.
- If a call times out, we record the most it could have cost.

### Live lines last the whole day

At first, commentary could use its part of the day's calls as fast as it liked. At seven calls a minute, one open page could use them all in 45 minutes, and a fan who came later saw no live lines until the next day.

Now background work earns its calls (`ai/allowance.ts`). Commentary's share is 60% of the day's calls and the highlights' is 20%. A fifth of a share is there when the day starts, the rest is earned evenly, and whatever is not used is saved.

- **Plenty saved** (15% of the share or more): every ball gets a live line.
- **Less than that:** only wickets and sixes, about one ball in ten. The newest other balls go along in the same call, up to four in all. One that gets no answer is tried once more.
- **Nothing saved:** the bank alone, until the next call is earned a few minutes later.

Neither may touch the last tenth of the day's calls, which is for questions and chat. What was earned is worked out from the time of day and the calls already counted in `ai_usage`, so nothing extra is stored and both copies agree. The day starts at midnight in California, when Google's does. Groq's calls are not part of the 1,500. They are for fans who are waiting.

We considered a fixed number of calls an hour. That is simpler, but it throws away what a quiet hour did not use, and most fans arrive after a quiet hour.

### Counting fans without storing anything

Every two seconds each copy announces how many fans it has, and all copies add up what they hear. A copy that goes quiet for six seconds is no longer counted, so a crash cannot leave a wrong number behind.

### Reactions are added up, not passed on

Sending every tap to every fan would mean fans multiplied by taps, the same growth that breaks chat first. So a page collects its taps for a second and sends the total. Each server adds up what it hears and announces one total a second. However many people tap, a phone gets at most one small message a second from each server. Nothing is stored, and no database is asked.

### The bot has no server code

The bot's picks depend only on the balls and on a seed made from the ball's number, so every phone works out the same bot. That costs the server nothing. Points against it are shown only beside your own, and only for overs you predicted. A bot that plays every over would otherwise sit on top of the leaderboard for ever.

### Sound without a single file

The crowd is filtered noise, and the bat is a short falling tone, both made by the browser's audio engine. So there is nothing to download and no licence to check. The radio uses the voices already on the device. It cannot read a line for every ball, because a line takes longer than a ball. It lets ordinary ones pass while it speaks, and breaks off for a boundary or a wicket.

The Hindi lines work like the English bank: written by an AI ahead of time, with gaps that code fills. Names are wrong to translate by rule, so all 22 are written out. No verb agrees with a player, because a name does not tell us anyone's gender.

### The app can show how it works

Each copy announces itself over Redis every two seconds, so either copy can list both. The page measures its own delays. It first works out how far the device's clock is from the server's, from the quickest of five requests. The answers for all fans are read from the database at most once every two seconds.

### The page works the score out for itself

The browser runs the same engine as the server. It adds up the balls it receives, then compares its score with the one sent with each ball. If they ever disagree, or a `seq` is missing, it throws its copy away and asks for the match again. So a wrong score is never shown, and live updates need only the balls.

### The page does not wait in line

Opening the page from India means talking to a server in Sydney, and one trip there and back takes about 0.24 seconds. A new visitor needs several, so what counts is how many trips have to wait for each other.

At first they all did: page, then scripts, then match details, then live connection, then every ball so far. The score showed after 4.4 seconds. Now `index.html` asks for the match at the same time as the scripts, so both are there when the page starts, and the score shows after 2.5. The match so far comes over HTTP, where it is compressed: 18 KB instead of the 153 KB that the live connection would send. The live connection then only brings what is new.

It is a shortcut and nothing more. If that request fails, the live connection replays the match from the first ball, as before.

### A crowd costs one piece of work

Everyone who opens the page asks for the same match, and fans arrive together: at the start, or when an alert goes out. So that answer is read from the database and written out once for each ball, and everybody who asks in the meantime shares it (`shared.ts`). The number of the newest ball is part of its name. A new ball therefore always makes a new answer, and nobody can be given a match without it. A test lets 25 fans ask at once after each of eight balls.

### The score waits for the shot

A ball arrives before its shot has been drawn, so the numbers change only when the shot lands. Predictions cannot wait: the server closes an over when its first ball is bowled, so the page keeps the newest state beside the one on show and closes the buttons straight away.

### The story and the replays need nothing from the server

Every ball already carries its shot, its score and the win chance after it. The charts, the turning points, the shot maps and the replays are all worked out on the phone from the balls it has. They cost the server nothing, and they work offline. The sums are plain functions in `lib/story.ts`, kept apart from the drawing so that they can be tested.

### The ground is one canvas

A ball's `shot` holds an angle and a distance, chosen by the simulator. The page turns those into a path through the air and draws it with a small perspective camera. One canvas costs far less than hundreds of moving elements. It holds 60 frames a second with the processor slowed to a quarter of a laptop's speed.

### Offline, the page saves balls and not the scorecard

A service worker keeps a copy of the page and the files it names. The page itself saves the balls of the current match every ten seconds, and at once when the connection drops. Opened offline, it works the scorecard out again from those balls, so a damaged copy gives no score instead of a wrong one.

- The API is never cached, so an old score cannot pass for a live one. The page says it is offline and gives the time of the last ball.
- The page is fetched from the network first and from the copy second, so fans get a new release on their next visit.
- A new copy replaces the old one only after every file has arrived.
- When the match on the device is still being played, only the missing balls are downloaded.

### Wicket alerts run beside the match

After a wicket is saved, the server that bowled it sends the alerts. Each ball is saved by exactly one server, so nobody is told twice. A slow push service cannot delay a ball, because nothing waits for it.

- **They last for one match.** A wicket falls about every 50 seconds and the demo never ends. Fans get a confirmation, each wicket, then the result.
- **They are not stored for retry.** If the server stops while sending, some fans miss that wicket. Late news of a wicket is worse than none, so the push service also drops it after two minutes.
- **The address is checked.** A browser gives us a web address to call. We accept only the push services of the main browsers, so nobody can make our server call an address inside its own network.
- **The signing key comes from the server's one secret**, using HKDF with its own label. Every copy has the same key, and there is no second secret to look after.

### Page and API share one address

The server hands out the built page, so there is no CORS to get wrong. The security policy allows scripts only from our own server. A script smuggled into a name or a chat message could not run, so it could not take a login token.

### Sessions instead of JWTs

Every request has to check the user's current role in the database anyway, because a role inside a token stays valid after it is taken away. With that lookup needed, a JWT saves nothing, and a session can also be ended at once. The cost is one indexed query per signed-in request.

### Looking after an account

Changing a password or deleting an account asks for the password again, so an unlocked phone is not enough. Wrong ones count together with those at the login page. A new password signs out every other device in the same transaction. Deleting an account removes its predictions, messages and alerts through the database's own links.

The two public test logins are shared by many people, so nobody may change them for everyone else.

### Access is declared, not coded

Each route states `access: 'public' | 'user' | 'admin'`, and one hook enforces it. A route that leaves it out stops the server from starting.

### Guessing is slowed, but nobody can be locked out

Ten wrong passwords for one account from one address, and that address waits a minute. Only wrong ones count, so fifty people can use the same test login at once. The count is checked while a guess has its turn to be hashed, so a thousand guesses sent together are still counted one by one.

There is also a limit of 100 a minute per account, for an attacker with many addresses. On its own that would let anyone lock out anyone else. So while it is in force, an address that has not guessed wrong may still try. The owner gets in, and each new attacking address gets one guess a minute.

### What we pay for is what we limit

A request of 60 bytes can ask for an hour of balls, over a megabyte. Counting requests would still let one address download a gigabyte a minute, and the server's bill is for data sent. So each address has 500 MB an hour on each copy, across the API, the page and the live feed.

### A flood cannot delay a ball

- The match has its own database connections. Requests cannot use them up.
- Replays go out 50 balls at a time, each group after the one before has left. A thousand connections that never read cannot fill the memory.
- The feed is one-way. A fan who sends a stream of messages is disconnected.

### Password hashing takes turns

Argon2id is slow on purpose. Only two hashes run at once, so a burst of signups cannot use all the CPU and hold up the match. If 200 are already waiting, the next is told to try again. With 50 signups at the same moment on a laptop, balls stayed within 2 ms of schedule.

## Where it runs

One Arm server on AWS EC2 in Sydney runs everything in containers: Caddy, two copies of the app, Postgres and Redis. `deploy/aws/template.yml` describes all of it.

- **Each container has only the rights it needs.** The app runs as an ordinary user, cannot change its own files, and logs in to the database without superuser rights. No container can use the server's AWS role.
- **Only web traffic gets in.** Ports 80 and 443 are open. There is no SSH, and Postgres and Redis cannot be reached from outside.
- **HTTPS** comes from Caddy, which gets and renews a free certificate.
- **Secrets** are encrypted in AWS Parameter Store. The server's role can read this app's settings and no others, and nothing secret is in the repo.
- **Releases** replace the two copies one at a time, so the match never stops. `deploy/aws/release.sh` does this for any commit on `main`. For a few seconds the two copies hold different versions of the page, so Caddy looks for a missing file on both.

Measured with 50 fans from GitHub's network: balls arrive in 143 ms at the median and 233 ms at worst. From India the median is about 150 ms. Most of that is the distance to Sydney, the only Region this AWS account may use.

## Trade-offs

- **The match cannot pause.** The brief asks for a ball at least every 3 seconds, so there is no break between overs or innings.
- **Balls are kept for 1 hour, and chat for 7 days.** The demo produces about 34,500 balls a day. A fan who is away longer is told the replay is incomplete.
- **Three reports take a message down** with nobody looking at it first. A group of three could misuse that, but a message that offends three people is worse if it stays for hours. Removed messages are not kept.
- **A forgotten password cannot be reset.** That needs a service that sends email, and the brief does not ask for one.
- **Signup reveals that an email is taken.** Hiding it needs email verification, which the required API does not allow for. Login does not reveal it.
- **If Redis is down, the general request limit is off.** The alternative is refusing every fan. Limits on chat, sign-ups and wrong passwords carry on, counted by each copy for itself.
- **The admin login is public,** so that everyone can try every feature. It is on the login page too. It can start the second match, choose the next ball and remove chat messages. It cannot stop the demo, read anything private or change anyone's role, and nobody can change its password.
- **The AI check on chat has limits.** On the free tier, a busy chat can use up the calls of a minute or a day. Then the rules decide alone, and they miss some disguises, such as upside-down text.
- **Changing the server's secret turns off alerts** that are already on, because the signing key changes with it. They last about ten minutes at most.
- **Ask the match covers about 33 topics.** Anything else is refused, even if the balls could answer it. A refusal is better than a wrong number.
- **Some good lines are thrown away.** The checks on the model are strict, so an innocent phrase such as "a second look" is refused on a ball that did not bring two runs. The fan keeps the line from the bank instead.
- **One machine.** Two copies of the app survive a crash or an update, but not the loss of the machine itself.

## How it is tested

- **Engine:** 400 simulated matches are recounted separately from their balls and compared with the scorecard. The rules were also broken on purpose, one at a time, to confirm that a test fails each time.
- **Contract:** the real server against a real Postgres, including 10 signups for one email at once, 25 servers bowling at once, and a database failure halfway through a ball.
- **Win chance:** compared with 3,000 real simulated matches, and with the scores of 500 more.
- **Live feed:** lost messages, no Redis at all, a fan who stops reading, and a ball placed at every moment of joining. The code was also broken in seven ways to confirm that a test fails each time.
- **Predictions and chat:** ten identical predictions at once, a prediction racing the first ball of its over, scoring twice, scoring after a crash, and twenty messages in the same instant.
- **Page:** two whole matches are followed ball by ball and must agree with the server, including the exact ball that closes each over.
- **Pulling the plug:** with a pretend network, the cut has to hold whatever the browser reports in the meantime, and the page has to ask for exactly the balls after its last one. Eight planted bugs in this and in What if? each made a test fail.
- **Bot:** someone who has watched every ball and someone who has just arrived must meet the same bot. Over 12 matches it has to vary its picks and still score more than always guessing high or low.
- **Hindi:** every ball of eight matches gets a line with no English and no empty gap left in it.
- **Match story:** over six matches, the overs add up to the score, every run off the bat is on somebody's shot map, and the turning points are the balls with the biggest swings.
- **Offline and alerts:** the service worker file runs against a pretend browser, including a release that arrives only in part. Alerts are tested with addresses that try to misuse the server. Seven planted bugs each made a test fail.
- **Ask the match:** over 100 ways of asking about the 33 topics, and over 60 questions that must be refused. Answers are compared with a separate count from the public feed at five points in a match.
- **AI parts:** a stand-in model replies with wrong names, wrong numbers, the wrong shape, too late or not at all. The connections to Google, Groq and Cloudflare are tested over real HTTP against a stand-in server that answers the way their documentation says. 53 planted bugs each made a test fail. We also rehearsed an outage: the app ran with a Google key that does not work and the real spares.
- **Attacks:** a copy of the server in production mode was attacked with floods, faked addresses, nonsense in every field, every route with every kind of login, and connections that never read. What that found is now covered by tests, and 16 planted bugs each made one fail.
- **Drill:** every push starts the production setup and kills one copy of the app while 50 fans watch. All of them must get every ball, in order, within a second. The database is then restarted in the middle of a match, and neither copy may go down. It also checks that the page opens while one copy is missing its files.
- **By hand:** a hard kill and restart, a clean shutdown, and a database outage.

## What breaks first at 100,000 fans

1. **Chat.** Every message goes to every fan, so traffic grows with fans multiplied by messages. It would need sampling or smaller groups long before anything else fails.
2. **Bandwidth.** A ball is about 800 bytes, so 100,000 fans means 80 MB per ball, or roughly 260 Mbit/s on average. Sending only what changed would cut most of it.
3. **Connections per process.** Each copy stops at 5,000 connections, so 100,000 fans need 20 copies. Redis already lets us add them. One process could probably hold more, but we have not measured it.
4. **Everyone reconnecting at once** after a restart. Replay is served from memory and fans wait a random moment before reconnecting, which spreads the load.

The database is not on this list. It stores one ball every 2.5 seconds however many fans are watching.
