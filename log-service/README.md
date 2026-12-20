# Listening log

Shows how many visits the player gets and which songs each visit played.

**What is stored** per play: a random visit number, the time, the tape and song, how many seconds were heard, whether it
reached the end, the kind of device (iPhone, iPad, Android, computer) and whether the app was opened from the home screen.

**What is not stored:** names, internet addresses, locations, cookies, or anything that links two visits of the same
person. Browsers that ask not to be tracked are not counted. Plays shorter than 5 seconds are ignored. Everything is
deleted after a year. The player says that plays are counted.

## On this computer

`npm start` in the project folder runs it too. The report is at http://localhost:8788. It holds only plays from this
computer and the home network.

## For the live site

It needs a free Cloudflare account. In this folder, once:

1. `npx wrangler login`
2. `npx wrangler d1 create the-reels-log`, then put the `database_id` it shows into `wrangler.toml`
3. `npx wrangler d1 execute the-reels-log --remote --file schema.sql`
4. `npx wrangler secret put REPORT_PASSWORD` and type a long password
5. `npx wrangler deploy`, which shows the address, such as `https://the-reels-log.<name>.workers.dev`
6. In `js/config.js` set `logUrl` to that address followed by `/log`, then publish the player

The report is the address itself. Any user name works, with the password from step 4.

Until `logUrl` is set, the live player logs nothing.
