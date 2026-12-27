# Nightfall Vector Match Service

This is a matchmaking and low-rate player-state relay foundation for Render. It supports 40-player Battle Royale queues and 10-player Deathmatch queues, with Solo/Duo/Squad team-size grouping for Battle Royale.

## Run locally

```sh
npm install
npm start
```

Set `CLIENT_ORIGINS` to a comma-separated list of allowed frontend origins. Keep it `*` only for early testing; restrict it before launch.

## Important launch gap

This service currently matches sockets and relays bounded player position/rotation updates. It does **not** yet implement server-authoritative movement simulation, combat/hit validation, party invites, persistent accounts, reconnect recovery, or production anti-cheat. Do not advertise ranked or competitive online matches until those systems and load tests are complete.
