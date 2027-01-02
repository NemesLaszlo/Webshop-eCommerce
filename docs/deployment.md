# Running the shop

![A proxy with HTTPS in front of the shop. Behind the shop MongoDB and a volume with the files, which both go into the backup, and if you want them Redis and a test mailbox. Outside Stripe, a mail server, and S3 or Azure in place of the volume](diagrams/deployment.png)

## On one server

You need Docker, a domain, a Stripe account and a mail server.

```bash
git clone https://github.com/NemesLaszlo/Webshop-eCommerce.git && cd Webshop-eCommerce
cp .env.example .env
```

First add the [webhook](payments.md#the-webhook-online) in the Stripe Dashboard, because the shop needs its secret to start with live keys. Then
fill in `.env`. Besides the [three values from Stripe](payments.md#setting-up-stripe), a real shop needs these:

```bash
PUBLIC_URL=https://shop.example.com
TRUST_PROXY=1
SMTP_HOST=smtp.example.com
SMTP_USER=shop@example.com
SMTP_PASSWORD='the password'
MAIL_FROM=My shop <shop@example.com>
```

- With a wrong `PUBLIC_URL`, the shop refuses to sign anybody in, because the requests seem to come from another site.
- `TRUST_PROXY` is the number of proxies in front of the shop. With 0 behind a proxy, all visitors share one address and block each other when
  they sign in. With a number that is too high, somebody can invent addresses and get around the limits. A shop that is online
  with 0 writes a warning to its log when it starts.
- Without `SMTP_HOST`, no email leaves the shop, and nobody can register: an account needs the link from an email. [Email](#email) explains the mail settings.
- Leave out `PORT`, `MONGODB_URI`, `STORAGE_FOLDER` and `REDIS_URL`. The Compose file sets them.

Before the first order, also set `SHOP_NAME`, `SHOP_CURRENCY`, `SHOP_COUNTRIES`, `SHOP_SHIPPING_FEE` and `SHOP_TAX_PERCENT`. The defaults are those of a demo: EUR, 27% tax,
a fee of 9.90 and eleven countries. The currency has to stay after that. See [Shop](#shop).

```bash
docker compose up -d --build --wait
```

The shop listens on `127.0.0.1:8080`. Put a proxy with HTTPS in front of it. With [Caddy](https://caddyserver.com/), this is the whole
configuration:

```
shop.example.com {
  reverse_proxy 127.0.0.1:8080
}
```

With nginx, the certificate comes first, because nginx does not load a configuration that names a missing file:

1. Get the certificate, for example with [Certbot](https://certbot.eff.org/) and its plugin for nginx (`apt install nginx certbot python3-certbot-nginx` on Debian and Ubuntu).
   The domain has to lead to this server, and port 80 has to be open. Certbot renews the certificate by itself, and the hook makes nginx take the new one.

   ```bash
   sudo certbot certonly --nginx -d shop.example.com --deploy-hook "systemctl reload nginx"
   ```

2. Write the file below as `/etc/nginx/conf.d/shop.conf`, with your domain in place of `shop.example.com`.
3. Check it, and let nginx load it: `sudo nginx -t && sudo systemctl reload nginx`

```nginx
server {
  listen 443 ssl;
  listen [::]:443 ssl;
  server_name shop.example.com;
  ssl_certificate     /etc/letsencrypt/live/shop.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/shop.example.com/privkey.pem;

  # Pictures arrive in parts of PICTURE_PART_SIZE: 900 KB, or up to 20 MB when you raise it. This is a little more than the largest part.
  client_max_body_size 25m;

  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    # TRUST_PROXY=1 takes the last address, which is the one that nginx saw.
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}

server {
  listen 80;
  listen [::]:80;
  server_name shop.example.com;
  return 301 https://$host$request_uri;
}
```

The first admin needs a mail server that works, because every new account does. Try it out. The command says what is wrong when it does not work:

```bash
docker compose exec shop node backend/dist/cli.js test-email you@example.com
```

Register in the shop, open the link in the email, and choose a name and a password. Then make your account an admin:

```bash
docker compose exec shop node backend/dist/cli.js admin you@example.com
```

If the email does not arrive, look into the spam folder, and then into the [log](#watching-it): it says why the mail server refused an email, and the shop
tries again. The link works for 24 hours, or as long as `EMAIL_LINK_LIFETIME` says.

Then run [`check-stripe`](payments.md#checking-the-setup). It says whether the keys, the webhook and the account at Stripe are right.

After a change in `.env`, run `docker compose up -d --wait`. `docker compose restart` keeps the old values.

The commands are `migrate`, `seed`, `admin`, `test-email`, `check-stripe` and [`delete-test-orders`](payments.md#deleting-test-orders). Without one, `cli.js` says
what each does. All but `test-email` bring the database up to date first. From the source, it is `npm run cli -- <command>`.

To see it with demo products first, follow [Try it](../README.md#try-it) on your computer. The password of the demo accounts is public, so never
put that database online: `docker compose --profile mailbox down --volumes` deletes it, with the pictures. As a safety net, `seed` refuses to run for a shop with
a real address, and a shop that starts with one blocks the demo accounts and all admins that still have this password. It also hides the demo texts of the
[pages that admins write](guide.md#pages).

## Settings

All settings are environment variables. The server checks them when it starts. When some are wrong, it does not start and names all of them, each with
what to write instead. The groups here are in the same order as in `.env.example`. A change needs a new start.

### Stripe

| Name | Default | What |
|---|---|---|
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | none, needed | see [Payments](payments.md#setting-up-stripe) |

`STRIPE_API_URL` is only for tests. It sends the requests to a stand-in for Stripe, and a shop that is online refuses it.

### Email

The shop sends links to register and to set a new password, and news about orders. It hands them to the mail server of your email provider. Look there for
"SMTP". Most of them give you a server, a user and a password. With these and `MAIL_FROM`, as in the [example](#on-one-server), you need nothing else.

After a change, run `docker compose up -d --wait` and then `test-email`, as [above](#on-one-server). It says in one sentence what is wrong, for example that the
server refuses the password.

| Name | Default | What |
|---|---|---|
| `SMTP_HOST` | `localhost`, in Compose `mailbox`: the test mailbox | the name of the mail server, without a port. In the test mailbox, nobody gets an email |
| `SMTP_PORT` | `587`, with `tls` `465`, with `none` `25`, for the test mailbox `1025` | set it only when your provider names another one |
| `SMTP_SECURITY` | `starttls`, for port 465 `tls`, for the test mailbox `none` | how the connection is encrypted. `starttls` begins without encryption and switches it on, and sends nothing when the server cannot. `tls` is encrypted from the start; providers also call it SSL. `none` is never encrypted, and is refused together with a password, except for `localhost`, `127.0.0.1`, `::1` and `mailbox` |
| `SMTP_USER`, `SMTP_PASSWORD` | none | both or neither. Some providers want a password that is only for programs |
| `SMTP_TIMEOUT` | `30s` | how long the server may take to answer, from `5s` to `5m`. An email that fails is tried again later. When emails arrive twice, the server needs more than a minute to take one: raise it, for example to `3m` |
| `MAIL_FROM` | `Webshop <shop@example.com>` | the sender of all emails: an address, or a name and an address. Most providers refuse an address that is not yours |

- **Copy the password as it is**, in single quotes. Then `#`, `$`, `%` and `\` need no special care. When it has a single quote in it, put it in double
  quotes. A password with both kinds, or with a single quote next to `$` or `\`, does not fit into the file; ask for another one.
- The server needs a certificate that is valid for the name in `SMTP_HOST`. When it comes from an authority of your own, for example in a company, tell Node.js
  about it: `NODE_EXTRA_CA_CERTS=/path/to/authority.pem`. In Docker, the file has to be in the container, so mount it as a volume.
- `localhost`, `127.0.0.1`, `::1` and `mailbox` count as a test mailbox. For a real mail server on the same computer, set `SMTP_PORT` and `SMTP_SECURITY` too.
  A shop that looks real, with a public address, live keys or `SMTP_USER`, writes a warning to its log when it starts with one of these names.
- While developing, any test mailbox works, for example [smtp4dev](https://github.com/rnwood/smtp4dev): `SMTP_HOST=localhost`, and its port in `SMTP_PORT`.
- When the mail server does not answer, or refuses an email, the shop tries again after 1, 2, 4 minutes and so on. After ten tries, about eight and a
  half hours, it gives the email up, and nothing sends it later. See [Watching it](#watching-it).

### Server

| Name | Default | What |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:5173`, in Compose `http://localhost:8080` | the address that customers open, without a path. In production it must be `https`, except for `localhost` |
| `PORT` | `5000`, in Docker `8080` | where the server listens |
| `TRUST_PROXY` | `0` | how many proxies stand in front, from 0 to 10 |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent` |
| `MONGODB_URI` | `mongodb://localhost:27017/webshop?replicaSet=rs0&directConnection=true`, in Compose the database of the Compose file | it must be a replica set, because of the transactions |

The image sets `NODE_ENV=production`. To run a real shop without Docker, set it yourself: only then does the shop insist on `https`, block the demo accounts and
hide the demo texts.

### Shop

| Name | Default | What |
|---|---|---|
| `SHOP_NAME` | `Webshop` | on the pages, in the emails and on the payments at Stripe, with at most 60 characters |
| `SHOP_CURRENCY` | `eur` | one of those that `.env.example` lists. Set it once. Prices are numbers without a currency, so a change would turn 10 EUR into 10 USD |
| `SHOP_COUNTRIES` | eleven countries of the EU | where the shop ships to, as two-letter codes |
| `SHOP_SHIPPING_FEE` | `9.90` | the same for every order and country, with the tax in it |
| `SHOP_FREE_SHIPPING_FROM` | empty: never | the value of the goods from which shipping is free |
| `SHOP_TAX_PERCENT` | `27` | the tax that all prices include |
| `SHOP_RESERVATION_MINUTES` | `30` | how long an order holds its goods while it waits for the payment, from 5 to 120 minutes. With more, one customer who never pays could keep goods out of the shop without end |
| `SHOP_LOW_STOCK` | `5` | with this many pieces or fewer, a product is running out, from 0 to 1000. With 0, only products that are sold out count |
| `SHOP_ALERT_EMAIL` | empty: no emails | one address that gets an email when money needs a person. See [Emails when something is wrong](payments.md#emails-when-something-is-wrong) |
| `SHOP_KEEP_ORDER_DATA_YEARS` | `8` | how long orders of deleted accounts keep the name and the address, from 1 to 100. See [Old orders](#old-orders) |

Orders keep the fee, the tax and the end of their reservation they were made with.

### Files

| Name | Default | What |
|---|---|---|
| `STORAGE` | `folder` | where the pictures are kept: `folder`, `s3` or `azure`. See [Pictures](#pictures) |
| `STORAGE_FOLDER` | `files`, in Docker `/data/files` | for `folder`: the path. Without a slash in front, it is inside `backend/` with `npm start` |
| `S3_BUCKET`, `S3_REGION` | none, needed for `s3` | the name of the bucket, and where it is |
| `S3_ENDPOINT` | empty: Amazon | the address of another provider with the API of S3 |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | none | the keys for `s3`. On a server at Amazon, a role can take their place |
| `AZURE_STORAGE_CONTAINER`, `AZURE_STORAGE_CONNECTION_STRING` | none, needed for `azure` | the name of the container, and the "Connection string" of the storage account |

### Pictures of products

| Name | Default | What |
|---|---|---|
| `PICTURE_MAX_MB` | `8` | the largest file that admins can upload, from 1 to 50 MB |
| `PICTURE_PART_SIZE` | `900kb` | the size of the parts in which a picture is sent, from `256kb` to `20mb`, with `kb` or `mb` |
| `PICTURE_MAX_MEGAPIXELS` | `50` | the largest picture, from 1 to 100 million pixels. More needs more memory: with a PNG of 100 megapixels, we measured up to 570 MB while the shop makes it smaller |
| `PICTURES_PER_PRODUCT` | `8` | from 1 to 30. A product that has more from before can keep or swap them, up to the number it has |

A proxy in front of the shop can refuse a large request. Caddy does not, and nginx stops at 1 MB when nobody changes it. So the pages send a picture in parts of 900 KB, and you
can raise `PICTURE_MAX_MB` without touching the proxy. How it works is in [Architecture](architecture.md#uploads).

- **The page says that the proxy refuses parts of this size:** the limit of the proxy is below `PICTURE_PART_SIZE`. Lower one or raise the other. At nginx, the limit is `client_max_body_size`.
- **Larger parts** mean fewer requests, which helps when the way to the server is long. The [configuration of nginx above](#on-one-server) lets every size through that the setting takes.
- Another client can still send a picture whole, to `POST /api/admin/images`. Then the proxy has to let all of `PICTURE_MAX_MB` through.

### Accounts

A time is a number with `s`, `m`, `h` or `d` right behind it, such as `90m`.

| Name | Default | What |
|---|---|---|
| `SESSION_LIFETIME` | `30d` | how long somebody stays signed in after the last visit, from `1h` to `365d`. A shorter time also shortens the sessions that exist, at their next visit |
| `RESET_LINK_LIFETIME` | `1h` | how long the link to set a new password works, from `5m` to `24h`. Whoever reads that email can take the account, so keep it short |
| `EMAIL_LINK_LIFETIME` | `24h` | how long the link to confirm an email address works, from `15m` to `7d` |

A link that is sent already keeps the end it had.

### Limits

`10/15m` means ten times in 15 minutes. The defaults fit most shops. Raise those for one network when many customers share one, such as a school or a
company; only `LIMIT_LOGIN_ADDRESS` is at its highest already. The limits protect accounts against guessing and mailboxes against flooding, so most of them allow
at most 100 times, in `15m` to `24h`. `LIMIT_ORDER` and `LIMIT_PAYMENT` only save work, so they can be higher, and their time can be as short as `1m`.

| Name | Default | At most | What it counts |
|---|---|---|---|
| `LIMIT_LOGIN` | `10/15m` | 100 | signing in to one account from one network |
| `LIMIT_LOGIN_ADDRESS` | `100/15m` | 100 | signing in to any account from one network |
| `LIMIT_LOGIN_ACCOUNT` | `100/1h` | 100 | signing in to one account from anywhere |
| `LIMIT_PASSWORD` | `10/15m` | 100 | typing the password again, to change the account |
| `LIMIT_EMAIL_LINK` | `20/1h` | 100 | asking for a link to confirm an address, from one network |
| `LIMIT_EMAIL_LINK_MAILBOX` | `3/1h` | 100 | emails with such a link to one mailbox |
| `LIMIT_EMAIL_TOKEN` | `20/1h` | 100 | opening such links, from one network |
| `LIMIT_PASSWORD_RESET` | `5/1h` | 100 | asking for a new password for one address, from one network |
| `LIMIT_PASSWORD_RESET_ADDRESS` | `20/1h` | 100 | asking for a new password for any address, from one network |
| `LIMIT_PASSWORD_RESET_ACCOUNT` | `3/1h` | 100 | emails for a new password to one account |
| `LIMIT_RESET_TOKEN` | `20/1h` | 100 | setting a new password with a link, from one network |
| `LIMIT_WITHDRAWAL` | `10/15m` | 100 | withdrawing from an order, from one network or by one customer who is signed in |
| `LIMIT_WITHDRAWAL_MAILBOX` | `20/15m` | 100 | withdrawing without a sign-in with one email address, from anywhere. Keep it higher than `LIMIT_WITHDRAWAL`, or one network can stop a customer |
| `LIMIT_ORDER` | `30/1h` | 100000 | orders of one customer |
| `LIMIT_PAYMENT` | `60/1m` | 100000 | how often one customer or admin can make the shop ask Stripe |

After a change of the number, what was counted still counts. After a change of the time, counting starts from zero.

### Cache of the catalog

| Name | Default | What |
|---|---|---|
| `CACHE` | `memory` | where the server remembers pages of the catalog: `memory` for one server, `redis` for several, `none` for no cache |
| `CACHE_MAX_SIZE` | `64mb` | only for `memory`: about how much memory the cache may take, from `1mb` to `1gb`, with `kb`, `mb` or `gb` |
| `REDIS_URL` | none, in Compose the Redis of the Compose file | needed for `redis`: `redis://` or, with TLS, `rediss://`, with the user if there is one, such as `redis://shop@redis.example.com:6379` |
| `REDIS_PASSWORD` | none | the password of Redis, as it is. In `REDIS_URL`, special characters have to be encoded, such as `%40` for `@`. Use only one of the two places |
| `REDIS_PREFIX` | `webshop:` with the host of `PUBLIC_URL` | the start of every key in Redis: up to 64 letters without accents, digits, dots, `-` or `_`, and between them also colons. Give each shop its own |
| `CACHE_CATALOG_LIFETIME` | `30s` | how old the stock in the catalog can be after an order, from `0s` to `1h`. `0s` is the same as `CACHE=none` |

[Cache](#cache) says what it does and when to use Redis, with examples.

## Old orders

When somebody deletes their account, their orders stay as they are, because shops have to keep their books. After some years, the shop removes the
personal data from them, for good. `SHOP_KEEP_ORDER_DATA_YEARS` counts full calendar years after the year of the order, in UTC. With 8, an order of
2026 loses its data at the start of 2035. The law of your country says how long you need it, so look it up before you open the shop.

- **Removed:** the name, the email address, the address without its country, how the order was paid, why a try to pay failed, the tracking number,
  and the reasons that admins typed for refunds.
- **Kept:** the number of the order, the products, all amounts, the tax, the dates, the country, the id of the payment, and which admin did what. In the
  history also what the shop or Stripe wrote about a cancellation, a refund that failed and a dispute, such as `lost`.
  Of a withdrawal, the times, the items and the admin who closed it stay, without the name and the email address.
- **Left alone:** orders of accounts that exist, however old they are. Also orders that wait for their payment, that have to be shipped, or that have an open
  dispute, a refund that is on its way or owed, or a withdrawal that is still to be paid back or closed. They follow when that is over.

A job looks for such orders six hours after the shop starts, and then every six hours. A new number of years holds from the next start of the shop. What is removed already does not come
back with a higher number.

An old order can still be paid back, but nobody gets an email about it. The reason that an admin types for a refund after the removal stays for
good, so do not write a name into it.

Two places are not covered. A [backup](#backup) holds the data until you delete it, so do not keep backups for ever. And Stripe has the name, the
address and the receipt of a payment, and keeps them by its own rules.

## Pictures

The shop tries its storage out when it starts: it writes, reads and deletes a small file. When that does not work, it does not start, and the
log names the settings to look at. Settings of a storage that is not chosen are ignored.

**A folder** is the default. The Compose file keeps it in the volume `files`. To use a folder of the server or a share that is mounted there,
write its path in place of the name of the volume in `compose.yaml`:

```yaml
    volumes: ["/mnt/webshop:/data/files"]
```

The shop runs as user 1000 and needs to write there: `chown 1000:1000 /mnt/webshop`. Mount a network share so that it reports an error when its
server is gone (for NFS: `soft`). Otherwise the shop waits forever, because it has no time limit for a folder.

**S3**, at Amazon or at another provider. In `.env`:

```ini
STORAGE=s3
S3_BUCKET=my-shop
S3_REGION=eu-central-1
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
# Only for other providers. S3_REGION is then what they say, often "auto" or "us-east-1".
S3_ENDPOINT=https://s3.example.com
```

The bucket has to exist and can stay private. The key needs `s3:GetObject`, `s3:PutObject` and `s3:DeleteObject` for the files, and
`s3:ListBucket` for the bucket. Without the last one, the shop does not start, because Amazon answers "access denied" for a file that is missing.

With `S3_ENDPOINT`, the name of the bucket is in the path of the address, such as `https://s3.example.com/my-shop/...`, and not in the domain. The
provider has to support that, and most do. Use `https`, unless the storage is in the same private network as the shop.

**Azure Blob Storage**: create a container without public access, and copy the connection string from "Access keys" of the storage account.
In `.env`:

```ini
STORAGE=azure
AZURE_STORAGE_CONTAINER=pictures
AZURE_STORAGE_CONNECTION_STRING=DefaultEndpointsProtocol=https;AccountName=...
```

**Moving to another storage.** Nothing moves the pictures by itself. Stop the shop, copy all files with their names (`images/...`), for example with
[rclone](https://rclone.org/), change the settings and start the shop again.

**Parts of an upload** are in the same storage, in `images/uploads/`, until the picture is made of them. When nobody finishes an upload, a job
deletes them 25 to 31 hours after its start. Delete nothing there yourself while somebody uploads.
They are pieces of the file as it was chosen, with everything in it, such as the place where a photo was taken. When your bucket keeps old versions of its files, deleting
only hides them: add a rule that removes old versions in `images/uploads/` after a few days.
With `STORAGE=folder`, a folder `~unfinished` beside the files holds those that are being written. It is nearly always empty.

## Cache

The server remembers pages of the catalog, products and categories for 30 seconds, so many visitors cause few questions to the database. The checkout
always reads the real price and the real stock from the database, so nobody pays an old price or buys something that is sold out.

| What changes | When the catalog shows it |
|---|---|
| a product or its stock, by an admin, and a rating | at the next visit |
| the stock, by an order, also when goods go back because it is canceled or refunded, by an admin too | after `CACHE_CATALOG_LIFETIME` at the latest |
| anything through a command, directly in the database, or on another server with `CACHE=memory` | the same |

A page that is open in a browser keeps what it has loaded for up to 30 seconds more.

**One server** needs no Redis. Its own memory is faster, and there is nothing to run. You do not have to write anything. This is the default:

```ini
CACHE=memory
CACHE_MAX_SIZE=64mb
```

64 MB is enough for about 8,000 pages with 12 products. When it is full, the cache forgets what was not used for the longest time. An answer that is larger than all of
it is not kept. The size is a guess from the length of the answers, because Node cannot say what something takes in memory. It is more often too high than too low.

**Several servers** also work with `memory`, but a new price can take 30 seconds to show on the others. With Redis, all of them show it at once. To use the one in the
Compose file, write this into `.env`, and then run `docker compose up -d --wait`:

```ini
CACHE=redis
COMPOSE_PROFILES=redis
```

A `--profile` in the command replaces `COMPOSE_PROFILES`. With the mailbox for trying things out, name both: `docker compose --profile mailbox --profile redis up -d --wait`.

It has no volume and needs no backup. It holds at most 128 MB, and forgets what was not used for the longest time. It needs no password, because it has no open port. If you
set `REDIS_PASSWORD`, it takes that one.

**A Redis of your own**, with TLS and a password. Leave `COMPOSE_PROFILES` out:

```ini
CACHE=redis
REDIS_URL=rediss://shop@redis.example.com:6380
REDIS_PASSWORD='a#b$c@d'
REDIS_PREFIX=my-shop
```

Leave `shop@` out if Redis only has a password and no users. Give it a limit too, with `maxmemory` and `maxmemory-policy allkeys-lru`, because visitors can ask for any
range of prices, and each one is an entry until its time is over.

- When Redis is away, the shop goes on and reads from the database. The log has one line when it goes, "Redis is away", and one when it is back. `/health/ready` stays as it is.
- When an admin changes a product while Redis is away, hangs or is full, the server that made the change does not read from the cache until it could clear it, and does that as
  soon as Redis is back. Until then, other servers can show the old product, for `CACHE_CATALOG_LIFETIME` at the longest. The same goes for all servers when that one stops
  before it could clear. The log says "The cache could not be cleared".
- Leave `readPreference` out of `MONGODB_URI`. With one that reads from secondaries, the server can load an old product right after a change, and keep it for that time.
- Shops with different addresses can share one Redis. The host in `PUBLIC_URL` keeps them apart. A copy for tests with the same address needs a `REDIS_PREFIX` of its own. Two shops
  with the same one would show each other's products. All servers of one shop need the same one.
- Nothing personal gets into it: no accounts, orders or reviews, and not what somebody searches for.

## Updating

```bash
git pull
docker compose up -d --build --wait
```

The new server brings the database up to date before it opens. The old one finishes its requests first. With a single server, the shop is
closed for some seconds in between.

**From a version with `SMTP_URL`** (before the end of December 2026), change `.env` first. The shop does not start while `SMTP_URL` is there, because
otherwise all emails would go to the test mailbox without a word. Write its parts into lines of their own:

| The old line | In its place |
|---|---|
| `SMTP_URL=smtps://user:p%40ss@mail.example.com` | `SMTP_HOST=mail.example.com`, `SMTP_PORT=465`, `SMTP_USER=user`, `SMTP_PASSWORD='p@ss'` |
| `SMTP_URL=smtp://user:p%40ss@mail.example.com:587` | `SMTP_HOST=mail.example.com`, `SMTP_USER=user`, `SMTP_PASSWORD='p@ss'` |

- In the address, special characters of the password were encoded, such as `%40` for `@`. Write the password as it is.
- `smtp://` also sent without encryption when the server offered none, and the shop refuses that. For a server in your own network that has none, set
  `SMTP_SECURITY=none`; then it takes no password.
- The start also checks `MAIL_FROM`.

After the update, try it out with [`test-email`](#on-one-server).

**From a version with the pictures in the database** (before the end of December 2026), the first start copies every picture to the storage, which can
take minutes. The shop does not answer until then, and Docker calls it unhealthy. So make a [backup](#backup) of the database, and copy the
pictures before you start the new version:

```bash
git pull
docker compose build
docker compose stop shop
docker compose run --rm shop node backend/dist/cli.js migrate
docker compose up -d --wait
```

The old version has to be stopped, because it cannot show pictures that have moved. The command to migrate also starts the database if it does not run.
It prints nothing when all went well. When it is interrupted, run it again: it goes on where it was, after five minutes at the latest.

## Backup

First the database, then the pictures:

```bash
docker compose exec -T mongo mongodump --oplog --archive --gzip > "webshop-$(date +%F).archive.gz"
docker compose exec -T shop tar -cz -C /data/files . > "webshop-files-$(date +%F).tar.gz"
```

In this order, no picture is missing: the shop deletes one a day after its last use at the earliest, so everything that the copy of the database
shows is still there for the second line. The second line has to finish within a day after the first one started.

`--oplog` makes the copy show one moment, although the shop goes on working: an order and the stock it took are both in it, or neither is. Run
it every day and keep the files on another machine. To go back, stop the shop, restore and start it again:

```bash
docker compose stop shop
docker compose exec -T mongo mongorestore --oplogReplay --archive --gzip --drop < webshop-2026-12-25.archive.gz
docker compose run --rm --no-deps -T shop tar -xz -C /data/files < webshop-files-2026-12-25.tar.gz
docker compose start shop
```

Pictures that are newer than the backup stay in the folder, and so do the parts of uploads that the backup does not know. They only take space. Personal data
that was removed from [old orders](#old-orders) after the backup is back, until the job runs again. Accounts that were deleted after the backup are
back too, and with them their orders keep the data: delete them again.

Payments go on while the shop is stopped. After it starts again, it asks Stripe about every waiting order whose time is over, before it cancels
one. It also asks for the events of Stripe since the backup, up to 30 days, so refunds and
disputes from that time come back. The shop does not know any more which of them the webhook brought, so one warning about events that did not arrive can be
wrong. Orders that were made after the backup are missing, but their payments are in the Stripe Dashboard, with the number of the order.

This is for the database and the folder of the Compose file. With a hosted database, S3 or Azure, use the backup of the provider, for example
versions of the files in the bucket. Without one, a picture that is deleted by mistake is gone.

## Watching it

- `/health/live` answers while the process runs. `/health/ready` also needs the database, and fails after 3 seconds without an answer; use it for a load balancer.
  Neither asks the storage: the shop can still sell without its pictures.
- The log is JSON, one line for each request to the API and for each event. Pages, pictures and health checks are not in it. Every error answer has a `requestId`, which is `req.id` in the log.
- When customers say that they cannot register, look for "An email could not be sent". New accounts need the link in it. [`test-email`](#on-one-server) tries the
  mail server out.
- When the mail server was gone for more than eight hours, look for "An email could not be sent and is given up". Nothing sends these emails again. Then
  look at the withdrawals of these hours: they are on the orders, with the time, the items and the address, but the customer has no confirmation. Send it yourself.
- Set `SHOP_ALERT_EMAIL`, and the shop [writes to you](payments.md#emails-when-something-is-wrong) when money needs a person or the events of Stripe do not arrive. When
  the mail server fails, this email waits too, so look at the log all the same.
- [`check-stripe`](payments.md#checking-the-setup) finds mistakes in the setup of Stripe. Run it after each change of the keys, the webhook or the account.
- "Redis is away", "Redis did not do what the cache asked for" and "The cache could not be cleared" are warnings. The shop works, only without its [cache](#cache).
- Look for `"level":50`, the errors: for example a refund that Stripe refused, an email that was given up, or a picture that the storage did not return.

```bash
docker compose logs shop --no-log-prefix | grep '"level":50'
```

## With more servers

Run as many as you like against one MongoDB. Sessions, limits and jobs are shared through it. Use a replica set with three members, or a hosted one
such as Atlas, and set `MONGODB_URI`. All of them need the same pictures: use S3, Azure, or a folder on a share that is mounted on every server. Each
part of an upload can reach another server, so with a folder of its own on each, an upload ends with "A part of this picture is missing". Set
`CACHE=redis`, so that a change by an admin shows on all of them at once. See [Cache](#cache).
