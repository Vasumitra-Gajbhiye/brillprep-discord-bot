# BrillPrep Discord Bot

The official Discord bot for BrillPrep. Students practise A Level Physics questions inside Discord and get their own marked answer with the working.

## What it does

- **A shared question.** A host previews a question and posts it. Everyone sees the same card, and each student gets a private result. A student's tap never changes the card.
- **Practice in the channel.** `/physics` gives one question. Everyone in the channel sees the question, the marked result and what follows, but only the student who started it can use its buttons. Anyone else who presses one gets a private note about `/physics`. Practice that starts from a private message, such as `/me`, stays private.
- **Another go.** After a miss, or an answer they mark as a guess, a student can try a different question on the same idea.
- **A check later on.** A few days after that, one fresh question on the idea is ready when the student next opens practice. The bot never sends a reminder.
- **More on the website.** Once a student has used today's questions, the bot says when more unlock and links to [brillprep.com](https://brillprep.com).
- **Their own records.** `/me` shows a student's allowance and results, and `/forget` deletes their records. Only they see either. `/forget` can't remove messages already in a channel.
- **Worked answers.** Every result is marked in green or red, with words and symbols beside the colour. It shows why the chosen option was tempting, when there is a note for it, and the working.
- **Reports.** A student can report a problem with a question from its result or their own question.

The bot holds no questions, answers or records. It asks the BrillPrep API for a card, sends the student's letter, and shows what comes back. The API decides what a student may do next and what counts towards the day.

| Command               | Who      | What it does                                        |
| --------------------- | -------- | --------------------------------------------------- |
| `/physics`            | Everyone | One practice question, public in the channel        |
| `/me`                 | Everyone | Today's allowance, recent results and a ready check |
| `/forget`             | Everyone | Delete your practice records, after confirming      |
| `/challenge`          | Hosts    | Preview a question, then post it, swap it or cancel |
| **Apps → Close card** | Hosts    | Close a posted card from its own message menu       |
| `/daily-limit`        | Admins   | Set how many questions a person can answer in a day |

`/challenge` and **Close card** start visible only to people with Manage Server. To let a host role use them, open **Server Settings → Integrations**, choose the bot and add the role to each command. The API makes its own check: only a host role it knows can post, even for someone with Manage Server. Anyone with Manage Server can still close a card.

### The daily limit

Someone with **Manage Server** can change how many practice questions each person can answer in a day, from 1 to 50. Questions a host posts don't count.

```
/daily-limit questions:5
```

Only the admin sees the reply. The change applies to that server from the next click, with no restart, and the reply gives the new limit and the old one. It works in any channel of the server. Nobody else sees the command, and the API refuses anyone without Manage Server even if you show it to them in **Integrations**.

- A server that has never used it has the API's own setting, which is 3 unless `DISCORD_DAILY_LIMIT` there says otherwise.
- Days start at 00:00 UTC. A person's answers count once across every server, against the limit of the server they are in.
- Lowering it below what someone has already answered means they are done for the day. They keep their results.
- An API that doesn't have this setting yet leaves the limit alone, and the reply says so.

## Set up

Needs Node.js 22.13 or later.

```bash
npm install
cp .env.example .env
```

| Variable              | Needed for           | Notes                                                                                             |
| --------------------- | -------------------- | ------------------------------------------------------------------------------------------------- |
| `DISCORD_TOKEN`       | Running, registering | The bot's token                                                                                   |
| `CLIENT_ID`           | Registering          | The application ID                                                                                |
| `BRILLPREP_API_URL`   | Running              | `https://…`, without a path                                                                       |
| `DISCORD_SERVICE_KEY` | Running              | The key for the practice API                                                                      |
| `MESSAGE_FORMAT`      | Optional             | `layout` (default) or `embed`. An embed puts pictures after the options                           |
| `PRIVATE_RESULT`      | Optional             | `replace` (default) turns a student's own card into its result. `below` sends it as a new message |
| `REGISTER_COMMANDS`   | Optional             | Commands to register on every start: `off` (default), `all`, or `hosted-only` to leave out `/physics`. The container sets `all` |

The bot needs **View Channel** and **Send Messages** where hosts post, and **Embed Links** when it uses embeds. It asks for the `Guilds` intent only and never reads messages. Don't give it Administrator or any other permission.

## Where it works

The API holds the list of servers and channels, and refuses everything else, so adding the bot to another server does nothing. The API can also pause one server or all of them, and that takes effect on the next click. Turn off **Public Bot** in the Developer Portal so nobody else can add it.

## Run it

```bash
docker build -t brillprep-discord-bot .
docker run --env-file .env brillprep-discord-bot
```

**This connects to Discord.** The bot has no port. Run one copy. Two for a moment during a restart is fine, because Discord accepts only one reply to each click. It exits with an error if Discord refuses its token or ends the connection for good, so set it to restart.

Each minute it sends the API totals for the day: minutes online, replies, and how many were slow, failed or refused. They say nothing about who, where or which question. The log has one JSON line for each problem, without Discord IDs, tokens or answers.

## Commands

| Command                                         | What it does                                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------------------- |
| `npm run dev`                                   | Runs the bot and restarts on changes. **Connects to Discord**                |
| `npm run build` then `npm start`                | Builds and runs it. **Connects to Discord**                                  |
| `npm run commands:register -- --guild <id>`     | Registers the commands in one server. Use `--global` for every server        |
| `npm run lint`, `npm run typecheck`, `npm test` | Checks. None of them connects to anything                                    |
| `npm run preview`                               | Writes `preview/index.html`, a drawing of every message. Connects to nothing |

The container registers the commands in every server the bot is in each time it starts, so a deploy that adds or changes one needs nothing more. The log says `commands_registered` with the number of servers, or `commands_not_registered` with Discord's error code. Restart the bot after adding it to another server.

`npm run dev` and `npm start` don't register anything unless `REGISTER_COMMANDS` is set. Leave it off on your own machine: with the live bot's token, it would replace the live commands.

To leave out `/physics`, set `REGISTER_COMMANDS=hosted-only` where the container runs. Adding `--hosted-only` when registering by hand does the same, but only until the container next starts. `/me` and `/forget` stay, so students can still find a check and delete their records.

Use either one server or `--global`, not both. Discord shows a command twice when it is registered both ways.

## Tests

The tests run the real bot and the real discord.js client against a fake Discord, which applies Discord's documented limits, and a fake practice API. The questions in [`test/fixtures`](test/fixtures) are synthetic.
