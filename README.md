# SE2 Planner

A build planner for Space Engineers 2. Put together a ship from blocks and see its parts, weight,
thrust, load limits and flight time. Block data comes from the
[Space Engineers 2 Wiki](https://spaceengineers2.wiki.gg/).

- Import your own blueprints or ones from the Steam Workshop
- Get thrusters suggested for the weight you want to lift
- See how long batteries, reactors, hydrogen and ice last
- Share a build with a link, no account needed

## Run it

You need Docker.

1. Copy `.env.example` to `.env` and set your own `DB_PASSWORD`.
2. Start it:

   ```
   docker compose up -d --build
   ```

3. Open <http://localhost:8090>.

The first start reads the whole wiki, which takes about four minutes. You can use the planner meanwhile.

Always open it under the same address. `localhost` and `127.0.0.1` count as two sites, each with its
own builds.

## Settings

These are the ones in `.env` you are most likely to change. [`.env.example`](.env.example) explains all of them.

| Name | Meaning |
| --- | --- |
| `DB_PASSWORD` | Password of the database. Set it before the first start |
| `DB_DIR` | Folder for the database's files. Set it before the first start |
| `APP_BIND` | `127.0.0.1` for this computer only, `0.0.0.0` for your network |
| `APP_PORT` | Port of the planner, 8090 by default |
| `PUBLIC_URL` | Address of the planner, for example `https://se2.example.com` |
| `TRUST_PROXY` | `true` behind nginx, `false` when browsers reach the planner directly |
| `MAX_STORAGE_MB` | How much visitors may save. At the limit, builds nobody opened for a year are deleted |

## Put it on a server

Every push to `main` builds the image `ghcr.io/voxel07/se2:latest`. If the package is private, run
`docker login ghcr.io` on the server first.

1. Copy a compose file and your `.env` to the server:
   - **With its own database:** [`docker-compose.yml`](docker-compose.yml). Replace `build: .` with
     `image: ghcr.io/voxel07/se2:latest`.
   - **With a MariaDB and Nginx Proxy Manager you already run:**
     [`deploy/docker-compose.yml`](deploy/docker-compose.yml). Check the names of the networks,
     set `DB_HOST`, `DB_NAME` and `DB_USER` in `.env`, and create the database once:

     ```sql
     CREATE DATABASE se2 CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
     CREATE USER 'se2'@'%' IDENTIFIED BY '<DB_PASSWORD>';
     GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER ON se2.* TO 'se2'@'%';
     ```

2. Set `PUBLIC_URL` in `.env`.
3. Start it, and later update it, with `docker compose pull && docker compose up -d`.

### Behind Cloudflare

Set the DNS record to *Proxied* and SSL/TLS to **Full (strict)**, and leave caching at the defaults. Then:

- **Nginx Proxy Manager:** forward to `http`, `se2planner`, port `8090`, with *Cache Assets* off.
  Put this into the *Advanced* settings:

  ```
  real_ip_header CF-Connecting-IP;
  if ($realip_remote_addr = $remote_addr) { return 444; }
  ```

- **Plain nginx:** copy [`deploy/cloudflare.conf`](deploy/cloudflare.conf) to `/etc/nginx/conf.d/` and
  [`deploy/nginx.conf`](deploy/nginx.conf) to your sites. Change the name and the certificate.

Both refuse visitors who do not come through Cloudflare.

## Admin page

`/admin` shows traffic and storage. Administrators can also update the wiki data, edit blocks and accept
changes that visitors suggest. It needs a login with Authentik:

1. Create an application with an **OAuth2/OpenID** provider: client type *Confidential*, a signing key,
   and the redirect URI `https://se2.example.com/api/auth/callback` with your address.
2. Bind it to the users or groups who may be administrators. Without that, **every** Authentik user is one.
3. Fill in `PUBLIC_URL` and the `OIDC_…` settings in `.env` and run `docker compose up -d`.

## Good to know

- **Your builds** belong to the browser you made them in. Anyone with the link can open a build and save
  a copy, but not change yours.
- **Edits** are kept in the browser at once and sent to the server every few seconds.
- **Blueprints** are in `%AppData%\SpaceEngineers2\AppData\Blueprints`. Ones from the Workshop are in
  `<Steam library>\steamapps\workshop\content\1133870`.
- **Wrong or missing block data?** Suggest a change on the Data page.

## Development

You need Go 1.27 and Bun 1.5. Start the database with `docker compose up -d db`, then the server and the
frontend, each in its own terminal:

```
cd backend
DATABASE_DSN="se2:<DB_PASSWORD>@tcp(127.0.0.1:3307)/se2planner" go run ./cmd/server
```

```
cd frontend
bun install
bun run dev
```

[AGENTS.md](AGENTS.md) explains how the code is laid out, how to test it, the rules behind the numbers
and why things are the way they are.

## Licence of the data

Wiki content is [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0). Game images belong to
Keen Software House.
