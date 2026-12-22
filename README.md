# BrillPrep Discord Bot

The official Discord bot for BrillPrep. Students practise A Level Physics questions inside Discord and get their own marked answer with the working.

## What it does

- **A shared question.** A host previews a question and posts it. Everyone sees the same card, and each student gets a private result. A student's tap never changes the card.
- **Private practice.** `/physics` gives one question only that student can see.
- **Worked answers.** Every result shows why the chosen option was tempting, when there is a note for it, and the working.
- **Reports.** A student can report a problem with a question from its result or a private card.

The bot holds no questions or answers. It asks the BrillPrep API for a card, sends the student's letter, and shows what comes back.

| Command               | Who      | What it does                                        |
| --------------------- | -------- | --------------------------------------------------- |
| `/physics`            | Everyone | One private practice question                       |
| `/challenge`          | Hosts    | Preview a question, then post it, swap it or cancel |
| **Apps → Close card** | Hosts    | Close a posted card from its own message menu       |

`/challenge` and **Close card** start visible only to people with Manage Server. To let a host role use them, open **Server Settings → Integrations**, choose the bot and add the role to each command. The API makes its own check of who is a host.

## Set up

Needs Node.js 22.13 or later.

```bash
npm install
cp .env.example .env
```

| Variable              | Needed for           | Notes                                                                                       |
| --------------------- | -------------------- | ------------------------------------------------------------------------------------------- |
| `DISCORD_TOKEN`       | Running, registering | The bot's token                                                                             |
| `CLIENT_ID`           | Registering          | The application ID                                                                          |
| `BRILLPREP_API_URL`   | Running              | `https://…`, without a path                                                                 |
| `DISCORD_SERVICE_KEY` | Running              | The key for the practice API                                                                |
| `MESSAGE_FORMAT`      | Optional             | `layout` (default) or `embed`. An embed puts pictures after the options                     |
| `PRIVATE_RESULT`      | Optional             | `replace` (default) turns a private card into its result. `below` sends it as a new message |

The bot needs **View Channel** and **Send Messages** where hosts post, and **Embed Links** when it uses embeds. It asks for the `Guilds` intent only and never reads messages.

## Commands

| Command                                         | What it does                                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------------------- |
| `npm run dev`                                   | Runs the bot and restarts on changes. **Connects to Discord**                |
| `npm run build` then `npm start`                | Builds and runs it. **Connects to Discord**                                  |
| `npm run commands:register -- --guild <id>`     | Registers the commands in one server. Use `--global` for every server        |
| `npm run lint`, `npm run typecheck`, `npm test` | Checks. None of them connects to anything                                    |
| `npm run preview`                               | Writes `preview/index.html`, a drawing of every message. Connects to nothing |

Add `--hosted-only` when registering to leave out `/physics`.

## Tests

The tests run the real bot and the real discord.js client against a fake Discord, which applies Discord's documented limits, and a fake practice API. The questions in [`test/fixtures`](test/fixtures) are synthetic.
