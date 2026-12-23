# SE2 Planner

A build planner for Space Engineers 2. It reads block and part data from the
[Space Engineers 2 Wiki](https://spaceengineers2.wiki.gg/) and works out parts, weight,
thrust, load limits and flight time.

- **Frontend:** Svelte 5, Vite and Bun 1.5 (`frontend/`)
- **Backend:** Go (`backend/`)
- **Database:** MariaDB 12.3 LTS

## Run it

You need Docker.

1. Copy `.env.example` to `.env` and set a password of your own.
2. Start it:

   ```
   docker compose up -d --build
   ```

3. Open <http://localhost:8090>.

On the first start the server reads the whole wiki, about 530 pages in four minutes.
The planner works meanwhile and fills in as pages arrive.

Always use the same address: `localhost` and `127.0.0.1` count as two different sites,
each with its own builds.

### Settings in `.env`

| Name | Meaning |
| --- | --- |
| `DB_PASSWORD` | The planner signs in to its database with it, as the user `se2` |
| `DB_DIR` | Folder for the database's files. Empty: Docker keeps them in a volume. A new folder starts with an empty database, so choose it before the first start |
| `MAX_STORAGE_MB` | Most MB visitors may save, 1000 (1 GB) by default, `0` for no limit |
| `MAX_BUILD_AGE_DAYS` | At that limit, builds nobody opened for this long are deleted, 365 by default, `0` for never |
| `APP_BIND` | `127.0.0.1` for this computer only, `0.0.0.0` to open it to your network |
| `APP_PORT` | Port of the planner |
| `DB_PORT` | Port of the database on this computer, for development |
| `PUBLIC_URL` | Address of the planner, for example `https://se2.example.com` |
| `COOKIE_SECURE` | Protects the session cookies on https. Leave it empty to follow `PUBLIC_URL` |
| `TRUST_PROXY` | `true` behind nginx, `false` when browsers reach the planner directly |
| `RATE_LIMIT` | Most API requests per address and minute, 300 by default. `0` switches off this limit and those on uploads and on storage per day |
| `SAVE_SECONDS` | How long the browser collects edits to a build before it sends them |
| `MODELS_DIR` | Folder with 3D models for the blueprint view, `models` by default, see below |
| `OIDC_…` | Login for the admin page, see below |

Nobody types the password in, and visitors never see it. It is set when the database is first
created; changing it in `.env` later does not change it in the database. The user `se2` can use the
planner's database and nothing else. The database's own administrator has a random password, can only
sign in inside the database's container, and is not needed.

`MAX_STORAGE_MB` counts what visitors save: builds and requests to change the catalog. When it is
reached, builds that nobody opened for `MAX_BUILD_AGE_DAYS` are deleted, the longest unopened first,
until a twentieth of the limit is free. Below the limit nothing is ever deleted. If no build is that
old, nothing more is saved until someone deletes something: builds can still be opened and made
smaller, and browsers keep unsaved edits. A browser that has a copy of a deleted build can restore
it. The admin page shows how much is used.

Not counted are the wiki's data (a few MB), the traffic counts (at most a tenth of the limit), the
database's own files (about 200 MB) and the log files (at most 60 MB).

Links to builds use the address in the browser. For others to open them, the planner has to be
reachable for them under that address.

### Real models in the 3D view

The 3D view shows armor as it is, some blocks as simple models and the others as boxes. To see the game's own models, make them
from your install. You need Go:

```
cd backend
go run ./cmd/genmodels -game "E:/SteamLibrary/steamapps/common/SpaceEngineers2" -models ../models
```

That writes one file for each block, such as `Battery 1.5 m.glb`, into a folder for each level of detail,
169 MB in all. The planner finds them without a restart; just open the ship again. *Models* above the ship then
switches between them and the planner's own simple models:

| Models | Folder | Size | |
| --- | --- | --- | --- |
| Full detail | `0` | 113 MB | Everything the game has |
| High | `1` | 37 MB | Hard to tell from full detail. The default |
| Medium | `2` | 17 MB | Also used by the first two for what is far away |
| Low | `3` | 2 MB | For slow graphics cards. Small blocks lose their shape |

`-levels 1,2` writes only those. A browser loads only the blocks that a ship has.

To use a model of your own for a block, put any `.glb` file into the `models` folder itself, under the block's name,
with `-` for `/`. It is used at every quality. Its material called `paint` takes the block's colour.

To change the planner's own simple models, open a file from `frontend/blender` in Blender, save it, and run
`blender -b --factory-startup -P frontend/blender/export.py`.

The game's models belong to Keen Software House. Everyone who can open your planner can download
what is in the folder, so ask Keen before you use them on a public site.

### On the internet, behind nginx and Cloudflare

1. In `.env`, set `PUBLIC_URL=https://…` and a password of your own. Keep `APP_BIND=127.0.0.1` and
   `TRUST_PROXY=true`.
2. Copy [`deploy/cloudflare.conf`](deploy/cloudflare.conf) to `/etc/nginx/conf.d/` and
   [`deploy/nginx.conf`](deploy/nginx.conf) to where your sites are. Change the name and the
   certificate, then run `nginx -t` and reload. nginx then takes the visitor's address from
   Cloudflare and refuses everyone who does not come through Cloudflare.
3. In Cloudflare, set the DNS record to *Proxied* and SSL/TLS to **Full (strict)**. With
   *Flexible*, traffic between Cloudflare and your server is not encrypted.
4. Turn on *Authenticated Origin Pulls* and the two lines for it in `nginx.conf`.

Leave caching at Cloudflare's defaults: a *Cache Everything* rule that ignores the server's headers
could show one visitor's builds to another. Rocket Loader and Web Analytics do not work, because the
planner's pages only run its own scripts.

Without Cloudflare, leave out `cloudflare.conf` and the lines marked *Cloudflare* in `nginx.conf`.

Cookies are called `__Host-…` on https. Browsers take those only from the planner's own address, so
switching an existing planner from http to https starts new, empty sessions.

### Admin page with Authentik

`/admin` shows traffic, storage and all builds. Only administrators see it, can update the wiki data
and can edit blocks and items or accept what visitors ask for. Without a login set up, nobody can.

1. In Authentik, create an application with an **OAuth2/OpenID** provider: client type
   *Confidential*, a signing key selected, and the redirect URI
   `https://se2.example.com/api/auth/callback` with your address.
2. Bind the application to the users or groups who may use it. Without a binding, every Authentik
   user is let in. You can also name a group in `OIDC_ADMIN_GROUP`.
3. Put these into `.env` and run `docker compose up -d`:

   ```
   PUBLIC_URL=https://se2.example.com
   OIDC_ISSUER=https://auth.example.com/application/o/<slug>/
   OIDC_CLIENT_ID=…
   OIDC_CLIENT_SECRET=…
   ```

The planner's container must be able to reach the issuer's address. A login lasts 12 hours, or
until the planner restarts.

### Deploy the published image

Every push to `main` builds `ghcr.io/voxel07/se2:latest`
([workflow](.github/workflows/docker.yml)). A tag such as `v1.2.3` also publishes `1.2.3` and
`1.2`. To use it on a server, copy `docker-compose.yml` and `.env` there and replace
`build: .` with:

```
    image: ghcr.io/voxel07/se2:latest
```

Then start or update it with `docker compose pull && docker compose up -d`. If the package is
private, run `docker login ghcr.io` on the server first, with a token that has `read:packages`.

## Good to know

- **Updating the data:** after signing in on `/admin`, *Data → Update from wiki* reads only pages that changed.
  *Read everything again* reads all of them.
- **Builds and sharing:** every build has a UUID. Anyone who has it can open the build, by link
  or by pasting it on the Builds page, and save a copy. Only the browser that made a build can
  change it. A copy holds only the build.
- **Saving:** the browser keeps every edit at once and sends the build to the server every
  10 seconds (`SAVE_SECONDS`), when you leave it and when you share it. Edits that did not get
  through are sent the next time you open the planner in that browser.
- **Several tabs:** a build that is open in more than one tab of the same browser stays the same in
  all of them. The tab with the edit sends it; another one does if that tab was closed too early.
  Other browsers see changes when they load the build again.
- **Traffic:** the admin page counts requests, and users by their session cookie. IP addresses are
  not stored. Counts are kept for 31 days.
- **Sessions:** visitors need no login. A cookie marks builds as yours. It lasts
  one year and is renewed on every visit. Each browser also keeps a copy of its builds in
  local storage, so one that the server lost can be restored.
- **Block data:** there is one catalog, the same for everyone. Changes that administrators make on
  the Data page apply to all builds at once and survive wiki updates. Everyone else can suggest
  changes and new entries there. They change nothing until an administrator accepts them under
  *Admin → Requests*. The Data page shows visitors what became of theirs, for 90 days.
- **What goes in first:** neither the wiki nor the game's files say which part a block needs
  first. The planner guesses the first part on the wiki's list and marks it as a guess. Administrators
  enter the right one on the Parts tab or the Data page, others can suggest it. The filter *First part not entered* on the
  Data page lists what is missing.
- **Lift:** the reserve is lift beyond hovering. Between 20 % and 80 % air density,
  atmospheric thrusters fade in and ion thrusters fade out. Those limits come from the game's
  files; the even change between them is an assumption.
- **Flight time:** holding height and full thrust in the strongest sideways direction. A ship
  that is too heavy gets the times for its upward thrusters at full power. A ship without
  upward thrusters gets those of the suggested ones. Reactors and ice are used first, and batteries and
  tanks only help when those are too weak. When the fuel is gone, they carry on.
- **Electric and hydrogen thrusters together:** they share the weight evenly. When one kind runs dry,
  the other carries on alone and uses more, if it can hold the ship. Without electricity the flight ends
  as long as other blocks need some. The Energy tab shows how long each lasts, and how much power goes to
  thrusters, O2/H2 generators and other blocks.
- **Recharging:** from empty to full with the thrusters off. On its own, the ship charges with what its
  generators leave after the other blocks. At a base, only the batteries' own input limits it.
- **Sun and wind:** solar panels and wind turbines count at full output unless you switch them off on
  the Energy tab. The wiki gives no output for the wind turbine; the 400 kW are from the game's files.
- **Reactor fuel:** the 2.5 m reactor burns Uranium (4 kWh each), the 7.5 m one Enriched Uranium
  (1.2 MWh each). The amounts come from the game's files. Enter what is on board on the Energy tab;
  without fuel a reactor gives no power. Fuel counts towards the weight.
- **Ice:** O2/H2 generators make 4 L of hydrogen from one ice, 100 L/s in the 1.5 m one and 900 L/s in the
  5 m one. That and the 1,600 kW of the large one are from the game's files. Ice counts towards the weight,
  which is not reduced as it is used up. Without ice, the generators draw no power.
- **Speeding up and slowing down:** worked out from thrust, weight and gravity, up to the game's
  limit of 300 m/s (1,080 km/h; the Thrust tab switches between the two units), for the empty and the
  full ship. Braking uses the full thrust of the thrusters on the opposite side.
- **Cargo:** containers, connectors, barrels, crates and ship tools count as cargo space.
- **Suggested thrusters:** the lightest mix, with every thruster counted as 20 kg extra so that
  a few larger ones win over hundreds of small ones.

## Blueprints

*Import blueprint* takes a folder or a single `.vrb` file.

- **Your own:** `%AppData%\SpaceEngineers2\AppData\Blueprints`
- **Steam Workshop:** subscribe to the blueprint and let Steam download it. It is then in
  `<Steam library>\steamapps\workshop\content\1133870\<number>`.

The format is not documented. The importer finds blocks by the IDs in the game's own files and
was tested with the worlds that ship with the game and with a player's blueprint. Which way the
thrusters push is worked out from the cockpit, or a flight or control seat. Without one, set it
on the Build tab. Blocks without a wiki page stay in the build but count for nothing
until an administrator adds them on the Data page under the same name.

After a game update that adds blocks, renew the ID table, the shapes and the blocks for the editor,
and rebuild. `-base` is the folder of a blueprint that you saved with the new version:

```
cd backend
go run ./cmd/genblockmap -game "E:/SteamLibrary/steamapps/common/SpaceEngineers2"
go run ./cmd/genmodels -game "E:/SteamLibrary/steamapps/common/SpaceEngineers2" -models ../models
go run ./cmd/genlibrary -game "E:/SteamLibrary/steamapps/common/SpaceEngineers2" -base "<Blueprints folder>/<ship>"
```

### Edit a blueprint

On the *3D view* page, open a blueprint and press *Edit*, or start with *New ship*. You can place, move,
turn, paint and remove blocks. *Download* gives you a zip file: unpack it into the Blueprints folder
above and the ship is in the game. The ship stays open while you look at other pages, but not when you close the tab,
so download it before that.

An opened blueprint is also added to your builds, and *Stats* shows its weight, thrust, flight time and parts there.
The build follows your changes to the ship. If you change its blocks on the Builds page, it stays as you made it and the
ship gets a new one. A new ship gets its build when you press *Stats*.

- *Full screen* gives large ships more room.
- The cube at the top right shows how the ship is turned. Click a side, an edge or a corner of it to look from there, or drag it.
- *Section* (`C`) cuts the ship open so that you can work inside, like the section analysis in Fusion. Choose which side
  to hide and move the cut with the slider or `,` and `.`. Hidden blocks cannot be changed, and nothing is lost.
- The block to place is shown as it will be, with its real model if there is one. Its frame is green where
  it holds, yellow where nothing holds it and red where it has no room.
- Drag on the ship while placing to see a line of blocks, and let go to place it. Drag beside the ship, or with Shift and
  the middle button, to turn the view.
- Blocks turn by themselves so that their conveyors connect. You can point at the end of a pipe or right beside it, and a
  corner goes on to the side you point at. `J` goes to the next way that connects, and `R`, `T` and `F`
  turn the block by hand. You can also drag a corner of the block you placed last or of what is selected.
- `Ctrl+K` leaves the search field, so that the next key works on the ship.
- To take several blocks, click them with Shift, or draw a window: to the right it takes the blocks that are
  all inside, to the left also those it touches. It takes hidden blocks behind them, too.
- Drag what is selected to move it. It snaps to a place nearby where it holds.
- Mouse and keys are those of Autodesk Fusion: the middle button moves the view, with Shift it turns it,
  `S` searches a block, `M` selects, `A` paints, `Del` removes and `F6` shows all. *Keys* in the editor lists them.

- Give a changed ship a new name, so that it does not replace the old one.
- Ships on rotors, hinges and connectors are shown but only the main ship can be edited.
- New rotors, pistons, hinges and wheel suspensions cannot be placed, because they need a second ship.
  A few other blocks are missing because no world of the game has one to copy.
- Blocks hold on to each other only at certain places, as in the game. The download warns about blocks that would fall off.

## Development

Needs Go 1.27 and Bun 1.5. Start only the database with `docker compose up -d db`, then:

```
cd backend
DATABASE_DSN="se2:<DB_PASSWORD>@tcp(127.0.0.1:3307)/se2planner" go run ./cmd/server
```

```
cd frontend
bun install
bun run dev
```

Checks:

```
cd frontend && bun test && bun run check
cd backend && go vet ./... && go test ./...
```

Two groups of Go tests are skipped unless you set these variables:

- `TEST_DATABASE_DSN`: a separate, empty database. Then run `go test -p 1 ./...`, because the packages share it
- `SE2_GAME_DIR`: the game's folder, to read all shipped worlds with the blueprint importer

## Data and licence

Wiki content is [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0). Game images
belong to Keen Software House. The server reads only what the wiki's `robots.txt` allows: the
sitemap, article pages and images, with a pause between requests.
