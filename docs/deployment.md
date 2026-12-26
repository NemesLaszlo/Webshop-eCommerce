# Running the shop

![A proxy with HTTPS in front of the shop, MongoDB and a volume with the files behind it, Stripe and a mail server outside](diagrams/deployment.png)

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
SMTP_URL=smtps://user:password@mail.example.com
MAIL_FROM=My shop <shop@example.com>
```

- With a wrong `PUBLIC_URL`, the shop refuses to sign anybody in, because the requests seem to come from another site.
- `TRUST_PROXY` is the number of proxies in front of the shop. With 0 behind a proxy, all visitors share one address and block each other when
  they sign in. With a number that is too high, somebody can invent addresses and get around the limits.
- Without `SMTP_URL`, no email leaves the shop, and nobody can register: an account needs the link from an email.
- Leave out `PORT`, `MONGODB_URI` and `STORAGE_FOLDER`. The Compose file sets them.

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

The first admin needs a mail server that works, because every new account does. Register in the shop, open the link in the email, and choose a name and
a password. Then make your account an admin:

```bash
docker compose exec shop node backend/dist/cli.js admin you@example.com
```

If the email does not arrive, look into the spam folder, and then into the [log](#watching-it): it says why the mail server refused an email, and the shop
tries again. The link works for 24 hours.

After a change in `.env`, run `docker compose up -d --wait`. `docker compose restart` keeps the old values.

To see it with demo products first, follow [Try it](../README.md#try-it) on your computer. The password of the demo accounts is public, so never
put that database online: `docker compose down --volumes` deletes it, with the pictures. As a safety net, `seed` refuses to run for a shop with
a real address, and a shop that starts with one blocks the demo accounts and all admins that still have this password.

## Settings

All settings are environment variables. The server checks them when it starts and says which one is wrong.

| Name | Default | What |
|---|---|---|
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | none, needed | see [Payments](payments.md#setting-up-stripe) |
| `PUBLIC_URL` | `http://localhost:5173`, in Compose `http://localhost:8080` | the address that customers open, without a path. It must be `https` in production |
| `PORT` | `5000`, in Docker `8080` | |
| `TRUST_PROXY` | `0` | how many proxies stand in front |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent` |
| `MONGODB_URI` | the database of the Compose file | it must be a replica set, because of the transactions |
| `STORAGE` | `folder` | where the pictures are kept: `folder`, `s3` or `azure`. See [Pictures](#pictures) |
| `STORAGE_FOLDER` | `files`, in Docker `/data/files` | for `folder`: the path. Without a slash in front, it is inside `backend/` with `npm start` |
| `S3_BUCKET`, `S3_REGION` | none, needed for `s3` | |
| `S3_ENDPOINT` | empty: Amazon | the address of another provider with the API of S3 |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | none | the keys for `s3`. On a server at Amazon, a role can take their place |
| `AZURE_STORAGE_CONTAINER`, `AZURE_STORAGE_CONNECTION_STRING` | none, needed for `azure` | |
| `SMTP_URL` | `smtp://localhost:1025`, in Compose the test mailbox | for example `smtps://user:password@mail.example.com` |
| `MAIL_FROM` | `Webshop <shop@example.com>` | the sender of all emails |
| `SHOP_NAME` | `Webshop` | |
| `SHOP_CURRENCY` | `eur` | set it once. Prices are numbers without a currency, so a change would turn 10 EUR into 10 USD |
| `SHOP_COUNTRIES` | eleven countries of the EU | where the shop ships to, as two-letter codes |
| `SHOP_SHIPPING_FEE` | `9.90` | |
| `SHOP_FREE_SHIPPING_FROM` | empty: never | the value of the goods from which shipping is free |
| `SHOP_TAX_PERCENT` | `27` | the tax that all prices include |
| `SHOP_KEEP_ORDER_DATA_YEARS` | `8` | how long orders of deleted accounts keep the name and the address, from 1 to 100. See [Old orders](#old-orders) |

Orders keep the fee and the tax they were made with.

## Old orders

When somebody deletes their account, their orders stay as they are, because shops have to keep their books. After some years, the shop removes the
personal data from them, for good. `SHOP_KEEP_ORDER_DATA_YEARS` counts full calendar years after the year of the order, in UTC. With 8, an order of
2026 loses its data at the start of 2035. The law of your country says how long you need it, so look it up before you open the shop.

- **Removed:** the name, the email address, the address without its country, how the order was paid, why a try to pay failed, the tracking number,
  and the reasons that admins typed for refunds.
- **Kept:** the number of the order, the products, all amounts, the tax, the dates, the country, the id of the payment, and which admin did what. In the
  history also what the shop or Stripe wrote about a cancellation, a refund that failed and a dispute, such as `lost`.
- **Left alone:** orders of accounts that exist, however old they are. Also orders that wait for their payment, that have to be shipped, or that have an open
  dispute, or a refund that is on its way or owed. They follow when that is over.

A job looks for such orders every six hours. A new number of years holds from the next start of the shop. What is removed already does not come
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

## Updating

```bash
git pull
docker compose up -d --build --wait
```

The new server brings the database up to date before it opens. The old one finishes its requests first. With a single server, the shop is
closed for some seconds in between.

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

Pictures that are newer than the backup stay in the folder. They only take space. Personal data that was removed from [old orders](#old-orders) after the
backup is back, until the job runs again. Accounts that were deleted after the backup are back too, and with them their orders keep the data: delete them again.

Payments go on while the shop is stopped. After it starts again, it asks Stripe about every waiting order whose time is over, before it cancels
one. Orders that were made after the backup are missing, but their payments are in the Stripe Dashboard, with the number of the order.

This is for the database and the folder of the Compose file. With a hosted database, S3 or Azure, use the backup of the provider, for example
versions of the files in the bucket. Without one, a picture that is deleted by mistake is gone.

## Watching it

- `/health/live` answers while the process runs. `/health/ready` also needs the database; use it for a load balancer. Neither asks the storage:
  the shop can still sell without its pictures.
- The log is JSON, one line for each request and event. Every error answer has a `requestId`, which is `req.id` in the log.
- When customers say that they cannot register, look for "An email could not be sent". New accounts need the link in it.
- Look for `"level":50`: a refund that Stripe refused, an email that was given up, or a picture that the storage did not return.

```bash
docker compose logs shop --no-log-prefix | grep '"level":50'
```

## With more servers

Run as many as you like against one MongoDB. Sessions, limits and jobs are shared through it. Use a replica set with three members, or a
hosted one such as Atlas, and set `MONGODB_URI`. All of them need the same pictures: use S3, Azure, or a folder on a share that is mounted on
every server.
