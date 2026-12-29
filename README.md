# gapps-vendor-tracker-automation

Google Apps Script automation for the Mozilla l10n vendor spend tracker (Google Sheets). Three scripts connect the tracker to Jira, to Smartling and to the vendor's invoice PDFs, so request intake, job data and invoice reconciliation no longer rely on manual copying.

The scripts run from a custom "L10n Tools" menu inside the tracker spreadsheet. No local tooling is needed to use them; this repository is the source of truth for the code and its change history.

## Menu

- **Sync now (Jira + Smartling)**: runs the Jira sync, then the Smartling sync, and shows one popup with everything that changed.
- **Preview Smartling sync (no changes)**: shows what the Smartling sync would do without writing anything.
- **Reconcile invoices…** and **Apply reconciliation**: the monthly invoice flow, see below.

Every change made by a sync is listed in the popup and appended to a `Sync log` tab (last tab on the right), with the old and new value.

## Scripts

### `sync_from_jira.gs`

Pulls open and recently created vendor intake tickets from Jira into the tracker's `AllJobs` tab. Also defines the menu.

- New tickets become new rows: job name, cost center, target locales, dates, status, Jira link, PM.
- For tickets already tracked, the Jira-owned fields (job name, deadline, locales, PM, cost center) are updated when the ticket changed in Jira. Every change is listed as "old → new"; nothing changes silently.
- Sheet-owned fields (status, word count, estimate, invoiced amount, notes) are never touched.
- Tickets for the other vendor (matched by component) and tickets closed without work are skipped and reported.
- The login is checked first: an expired or mistyped token is reported as such instead of producing an empty result.

### `sync_from_smartling.gs`

Reads the Smartling jobs created in the last 30 days from every project in the account and keeps `AllJobs` in step.

- Each tracked job is identified by its Smartling ID (`<projectId>:<jobUid>`) in the `Smartling job` column, which the sync creates after the last column on first run. The IDs are links to the job in Smartling.
- Jobs without a Jira ticket (the "automation" rows: CMS and website projects listed in `SMARTLING_CMS_PROJECTS`) get a new row once the vendor has work in them, with per-project defaults for cost center, content type, tone and rate.
- Jobs with a Jira ticket are linked to the existing row with the same name.
- Weighted words, estimate, job initiated and deadline are filled from the job's newest completed cost estimate, into empty cells only.
- Bundles: Smartling jobs named `<row name> | <page>` share one row. Bundle rows are recognised but never filled or renamed.
- Jobs with no vendor words that are not in progress (fully covered by translation memory, or not yet authorized) are left out and checked again at the next run.
- Anything ambiguous is listed under "PLEASE CHECK" in the popup with the ID to paste by hand.

### `reconcile_invoices.gs`

Monthly invoice reconciliation in two steps, with a human review in between.

1. **Reconcile invoices…** asks for a month, reads that month's invoice PDFs from the shared Drive folder, extracts subject and total from each, and matches them to tracker rows. It writes a `Reconciliation` report tab with one line per invoice and a checkbox: pre-ticked for clean matches, unticked with a written reason for anything doubtful.
2. **Apply reconciliation** acts only on ticked lines: it fills empty invoiced cells in the tracker (never overwrites) and writes the amount to the Jira ticket's invoiced field, filling empty tickets, verifying matching ones, and flagging (not changing) any that disagree.

On months that were already filled in by hand, the same two steps verify PDF ↔ sheet ↔ Jira and surface mismatches.

## How the sheet stays consistent

Each column has one owner, so the scripts never fight over a cell and people know where to make a change.

| Columns | Owner | Rule |
|---|---|---|
| Job name (ticket rows), Target Locale, Deadlines (ticket rows), Mozilla PM, CC, Jira Issue | Jira sync | Updated when the ticket changes |
| Job name (automation rows), Weighted Words, Estimate, Job Initiated, Deadlines (automation rows), Smartling job | Smartling sync | Filled into empty cells only, never overwritten |
| Status, Rate used, Invoiced, Invoice Month, Notes | People and the invoice reconciliation | Never touched by the syncs |

To rename a job, rename it at its source: the ticket's Name field for ticket rows, the job in Smartling for automation rows. A name typed directly into the sheet is restored at the next sync. The vendor names invoice lines after the row names, so rename early in a job's life.

## Repository layout

```
scripts/
  config.dist.gs           configuration template (copy to config.gs and fill in)
  config.gs                local deployment values, gitignored, never committed
  sync_from_jira.gs        Jira tickets → tracker rows; defines the menu
  sync_from_smartling.gs   Smartling jobs → tracker rows and values
  reconcile_invoices.gs    invoice PDFs → tracker + Jira amounts
```

## Deployment

The scripts live in the Apps Script project bound to the tracker spreadsheet (Extensions → Apps Script).

1. Copy `scripts/config.dist.gs` to `scripts/config.gs` and fill in the values: Jira URL, project key and field IDs; invoice folder ID and year; Smartling account UID, the projects without a Jira ticket, and the locale map. `config.gs` is gitignored and must never be committed.
2. In the Apps Script project, create one file per script (`config`, `sync_from_jira`, `sync_from_smartling`, `reconcile_invoices`) and paste the contents.
3. Add the credentials under Project Settings → Script properties: `JIRA_EMAIL` and `JIRA_TOKEN` (a Jira API token from id.atlassian.com → Security → API tokens), `SMARTLING_USER_ID` and `SMARTLING_SECRET` (an account-level API token from Smartling → Account Settings → API). Credentials live only in Script properties, never in code or in this repository. Script properties belong to one Apps Script project: a copy of the spreadsheet needs them entered again.
4. Enable the Advanced Drive Service: left sidebar → Services (+) → Drive API → version v2 → Add. This is used to convert invoice PDFs to text.
5. Reload the spreadsheet. The "L10n Tools" menu appears. Run "Preview Smartling sync" first to see what the first real run will do.

## Making changes

Develop and test in the Apps Script editor, ideally on a copy of the tracker: use the preview, then a real run, and check the popup and the `Sync log` tab. Once a change works, paste the file into this repository and open a pull request. Keep the two in sync: the Apps Script project is the deployment, this repository is the history and the place for review.

Before committing, check that no deployment values or credentials have crept into the scripts: everything instance-specific belongs in `config.gs`, and credentials only in Script properties.
