# Pages

React 19 with React Router, TanStack Query and Tailwind 4, built by Vite. There is no server rendering. Commands and invariants are in the `AGENTS.md` of the
repository; the look and how to check it are in `.claude/agents/frontend-developer.md`.

## Where things are

| Folder | What |
|---|---|
| `routes.tsx` | every address. A page is a file that exports `Component` and is loaded when it is opened |
| `shop/`, `orders/`, `accounts/`, `admin/` | the features: the pages, with everything that only they use |
| `ui/` | controls and building blocks for all pages |
| `api/` | the calls, the queries, and who is signed in |
| `hooks/`, `lib/` | hooks, and helpers without a look, that several features use |
| `layout/` | header, footer, guards, the page for errors |

| Inside a feature | What | Example |
|---|---|---|
| `pages/` | what an address opens, so what `routes.tsx` names. Its name ends in `Page` | `orders/pages/OrderPage.tsx` |
| `components/` | the parts of the pages | `orders/components/PaymentForm.tsx` |
| `hooks/` | hooks. The name of the file starts with `use` | `shop/hooks/useQuote.ts` |
| `lib/` | texts, rules and other helpers without a look | `orders/lib/orderSteps.ts` |

`admin/` has the area first: `orders/`, `products/`, `users/`, `policies/`, `overview/`, and these folders inside. An area with only a few files keeps them side by side. What
several areas of the admins use is in `admin/components/` and `admin/lib/`. No feature imports from another one: what two of them need goes to `ui/`, `hooks/` or `lib/`.

## Patterns

- **Reading:** `useQuery(read(api.orders.get, { params: { id } }))`, or `readPage` for a list. `Loaded` shows the waiting and the error. The key is the path of the endpoint with the request, so after
  a change `useRefresh()(api.orders.list)` loads the pages of the list that are in use again, and marks the others as outdated.
- **Writing:** `useForm` with the schema from `shared` for a form, `useMutation` with `call` for a button. The server's errors land at their fields. `reword`, `placeError` and
  `liftFields` (`lib/serverErrors.ts`) turn an error code into the text or the place that fits this page.
- **Sending twice is safe:** `useSentIds` gives the same content the same id, so a second try on the same page does not order or refund again. The ids are gone
  when the page is left or loaded again: whoever comes back starts a new order or refund, and has to see first what the last one did.
- **Filters and page numbers** live in the address (`useFilters`), the cart in `lib/cart.ts`, everything else that the server knows in TanStack Query. Only the draft of a form is a copy in state.
- **A file** is sent in parts by `PictureUpload` (`admin/products/lib/`), which repeats what gets lost. Nothing else sends bytes.
- **Money** is formatted by `useMoney`. Prices, stock and totals come from the server; at most a page multiplies the price of a line with its quantity.
- **Who is signed in** can change at any time, also in another tab. `sessionQuery` asks again when the window gets the focus, and `followSession` reacts to an error that says so. Either way,
  what belonged to the last person is forgotten.
- **A link from an email** has its token behind the `#`. `useLinkToken` takes it and removes it from the address. `EmailLink` (`accounts/components/`) asks the server once whether it
  still works, because every question counts as a try.
- **Texts of admins** for whole pages (terms, returns) go through `parsePolicyText` and `PolicyText`, which make elements and never HTML. The versions that an order sends are
  those of `usePolicyVersions`, which only loads again after a change or a refusal, so that nobody accepts a text that was not linked on their page.
- **After leaving a page:** `navigate()` is over before the old page is gone. `usePageGone` waits for that.
- **Payment:** the form of Stripe is a frame that CSS does not reach; `useStripeAppearance` (`orders/lib/stripe.ts`) hands it the tokens of `index.css`. What it answers is never shown as "paid": the page asks the server.

## Controls

`ui/` has `Button`, `ButtonLink`, `TextLink`, `OutsideLink`, `MailLink`, `IconButton`, `TextField`, `PasswordField`, `TextArea`, `Checkbox`, `QuantityField`, `Select`, `CategoryField`, `Dialog`, `ConfirmDialog`, and for pages
`PageHeading`, `Section`, `Loaded`, `Empty`, `Pagination`, `Notice`, `Note`, `ErrorNote` and `WriteToUs`. `Badge`, `StatusBadge`, `Disc` and `StockBadge` put a color and an icon next to a word. Use them, and extend one before writing another. Colors are tokens in `index.css`, with a value for light and one
for dark; a page never names a color of its own, it takes a `Tone`. The color of the header is also in `index.html`, for the bar of a phone's browser.

## Tests

What a page decides without a browser is a function in `lib/`, or in the `lib/` of the feature that alone uses it, with a test in `frontend/tests/lib/` or in the folder of the feature there. Everything a person does is tested in `tests/e2e/`, with roles and labels, never with CSS
classes. `everyone.spec.ts` checks every page with axe at 360 pixels, in light and dark: a new page goes into its list.
