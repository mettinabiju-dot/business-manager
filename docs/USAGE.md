# Usage guide

How to run a small business day to day with Business Manager. New here? Install it first with the
[install guide](INSTALL.md).

## A typical workflow

1. **Customers** → add the people or companies you invoice.
2. **Inventory** → add the products you sell (optional but it speeds up invoicing and tracks stock).
3. **Invoices** → create an invoice and send it.
4. **Payments** → record money as it comes in.
5. **Expenses** → record what you spend.
6. **Dashboard / Reports** → see income, expenses and profit.

## Signing in and roles

- The first account you create is the **Owner**. The owner can do everything, including **Settings** and **Manage users**.
- **Staff** accounts (added by the owner) can use all seven modules, but can't change settings, manage users,
  load sample data or delete all data.
- Use **Account** (bottom left) to change your own password. This signs you out on other devices.

## Every field is required

Forms don't accept empty or whitespace-only values. Email and phone numbers are checked for a valid format. Numbers
can't be negative. For cash payments, type `N/A` in the payment reference.

## Dashboard

Shows total income, total expenses, net profit and outstanding money (with how much is overdue). Below that: income
versus expenses for the last 6 months, products running low on stock, and your latest invoices. Click an invoice to open it.

## Invoices

- **New invoice:** choose a customer, dates, tax rate and status. For each line, pick a product (the description and
  price fill in automatically) or choose *Custom item* and type your own. Add more lines with **+ Add line**.
- **Draft vs Sent:** a *Draft* is a work in progress. It can't be paid and doesn't touch stock. *Sent* means issued.
- **Status** is worked out for you:

  | Status | Meaning |
  |---|---|
  | Draft | Not issued yet |
  | Pending | Issued, nothing paid, not yet due |
  | Partial | Some money received, balance remaining |
  | Overdue | Past the due date with a balance remaining |
  | Paid | Fully paid |

- **Open an invoice** by clicking its row. From there you can **Record payment**, **Mark as sent** (drafts), **Edit**,
  **Print / PDF** or **Delete**.
- **Print / PDF** opens a clean invoice with your business name and address. In the print dialog, choose
  *Save as PDF* to get a file you can email.
- **Stock:** issuing an invoice deducts stock for linked products. Editing or deleting it returns the stock. You can't
  sell more than you have.
- Deleting an invoice also deletes its payments, so you'll be asked to confirm.

## Customers

Keeps contact details and shows, for each customer, how much has been invoiced, paid and is still outstanding.
A customer who has invoices can't be deleted. Delete or reassign those invoices first.

## Payments

- **Pending payments:** every issued invoice with a balance, soonest due first. Click **Record payment** on any row.
- **Record payment:** amount (up to the balance), date, method and reference. Partial payments are fine.
- **Payment history:** everything received. **Remove** a payment if it was entered by mistake; the invoice balance goes back up.

## Expenses

Record the date, category, vendor, description and amount. Use the category filter and search box to find entries.
The header shows the total of what's currently displayed.

## Inventory

- Each product has a price, unit cost, stock on hand and a **reorder level**. A product is marked **Low** when stock
  is at or below its reorder level, and shows on the dashboard.
- **Adjust stock** adds or removes units, e.g. `+50` after a delivery or `-2` for damaged goods.

## Reports

Pick a period (this month, last 3 or 6 months, this year, all time, or custom dates) to see:

- **Invoiced**: amounts billed in the period.
- **Income received**: payments collected in the period (this is what counts as income).
- **Expenses** and **Net profit**, with a monthly chart and table.
- Expenses by category and top customers.

**Export CSV** downloads the monthly table and category totals for use in a spreadsheet.

## Settings (owner only)

- **Business name, address and currency**: shown across the app and on printed invoices.
- **Manage users**: add staff, reset their passwords, remove them.
- **Load sample data** (only into an empty database) and **Delete all data…** (asks you to type `DELETE`).

## Your data

Everything is stored in the `data` folder next to the app. Back it up by copying that folder while the app is stopped.
See the [install guide](INSTALL.md) for updating and restoring.
