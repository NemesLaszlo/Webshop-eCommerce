# Webshop

A web shop with Stripe payments, built with React, Express and MongoDB in TypeScript.

The shop is being rebuilt. The server is ready; the web client and the documentation follow in the next pull requests.

You need Node.js 26.15 or newer, and Docker.

```bash
npm ci
docker compose -f compose.dev.yaml up -d --wait   # MongoDB, and a mailbox at http://localhost:8025
cp .env.example .env                              # then fill in the test keys from Stripe
npm run cli seed                                  # demo products and accounts
npm run dev                                       # http://localhost:5000/api/products
```

## License

[MIT](LICENSE)
