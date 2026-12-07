# Business Manager

A centralized business management app for small businesses. It replaces the pile of spreadsheets and separate
tools used for invoices, expenses, payments and records with a single application: invoicing, expense tracking,
customer and payment management, inventory and financial reports, behind a login.

No npm dependencies. It runs on Node.js with a built-in SQLite database, so your data stays on your own computer.

## Quick start

Requires **Node.js 22.13 or newer**.

1. Download the ZIP from GitHub (**Code → Download ZIP**) and extract it.
2. Open a terminal in the extracted folder and run:

   ```powershell
   npm start
   ```

3. Open http://localhost:3000 and create your owner account.

Step-by-step instructions, updating and troubleshooting are in the **[install guide](docs/INSTALL.md)**.
How to use each module is in the **[usage guide](docs/USAGE.md)**.

## Modules

| Module | What it does |
|---|---|
| Dashboard | Total income, expenses, net profit, outstanding/overdue amounts, 6-month chart, low-stock alerts, recent invoices |
| Invoices | Create/edit/delete invoices with line items and tax, draft or sent, print to PDF, automatic overdue detection |
| Expenses | Record and categorize expenses, filter and search |
| Customers | Customer details plus invoiced / paid / outstanding per customer |
| Payments | Record (partial) payments, pending and overdue lists, payment history |
| Financial Reports | Income vs expenses by month for any period, expense categories, top customers, CSV export |
| Inventory | Products, prices, stock levels, reorder alerts, manual stock adjustment |

## Documentation

- [Install guide (ZIP)](docs/INSTALL.md)
- [Usage guide](docs/USAGE.md)

## Validation

Every field is required, and this is enforced on the server as well as in the forms (so it can't be bypassed).

- Blank and whitespace-only text is rejected everywhere, including every invoice line (description, quantity, unit price).
- Customer email must look like an email address; phone must be a valid number (7–15 digits, optional `+`, spaces, `()`, `-`).
- Numbers must be typed in (0 is accepted for cost, stock, reorder level and tax rate) and can't be negative. Selling price, expense amount and payment amount must be above 0.
- Dates must be real dates; the due date can't be before the issue date; payments can't exceed the balance.
- Payment reference is required too. For cash payments, enter `N/A`.

## Login and users

- **Owner** (the first account): everything, plus Settings and user management (**Settings → Manage users**).
- **Staff** (added by the owner): all seven modules, but no Settings, user management, sample data or reset.
- Passwords are hashed with scrypt; sessions are random tokens in an HttpOnly, SameSite=Strict cookie (7 days).
  Changing or resetting a password signs that user out elsewhere. Repeated failed logins are throttled.
- If the owner forgets their password, stop the server and run the command below. It removes all accounts
  (your business data is kept), and the setup screen appears again so you can create a new owner:

  ```powershell
  node -e "const {DatabaseSync}=require('node:sqlite'); const d=new DatabaseSync('data/business.db'); d.exec('DELETE FROM sessions; DELETE FROM users;')"
  ```

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `HOST` | `127.0.0.1` | Listen on this computer only. Use `0.0.0.0` to allow other devices |
| `DB_FILE` | `data/business.db` | Database location |
| `COOKIE_SECURE` | off | Set to `1` when serving over HTTPS |
| `ALLOW_REMOTE_SETUP` | off | Set to `1` to allow creating the first account from another device |

If you expose it beyond your own computer, put it behind HTTPS (e.g. a reverse proxy) and set `COOKIE_SECURE=1`.

## How it fits together

- Invoice status is derived: **Paid / Partial / Pending / Overdue** come from payments and due date. Only Draft/Sent is stored.
- Issuing an invoice deducts stock for linked products; editing or deleting returns it. Overselling is rejected.
- Payments cannot exceed the outstanding balance, and drafts cannot receive payments.
- "Income" means payments actually received (cash basis); "Invoiced" shows billed amounts.

## Project layout

```
server.js        HTTP server, REST API (/api/...), SQLite schema, authentication
public/          index.html, style.css, app.js (single-page frontend)
docs/            INSTALL.md, USAGE.md
data/            business.db (created on first run, not committed)
```

## License

[MIT](LICENSE)
