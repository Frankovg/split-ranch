# 06 — Google Sheets

> **Status: not built. Design agreed 2026-12-10; layout based on the group's existing workbook (tab `2027` of "Balance Gastos.xlsx").** This replaces the earlier read-only, period-based design (periods were removed on 2026-11-16). Nothing in the code or the database exists for it yet.

Each group can have **one Google spreadsheet**, shared with every member as **Editor**. It has **one table tab named after the group**, with **one row per calendar month** (all years, in order) and **one column per category**. The app fills the category and total columns with that month's totals. Members fill the other columns (savings per member, comments) by hand, and the app never touches them.

The database stays the source of truth for everything the app writes. The spreadsheet is a shared working document, not a read-only mirror.

## Decisions (2026-12-10)

| Question | Decision |
|---|---|
| How the sheet is written | Plain backend code calling the Google Sheets and Drive REST APIs. **No LLM**: the totals must be exact and repeatable, and no step needs language understanding. The AI assistant may later get a "sync Sheets" tool that calls the same function |
| Who creates the file | The member who connects Sheets, with a one-time `drive.file` grant from their Google account. The file lives in their Drive and they own it |
| Who writes it afterwards | The project's **service account**, which the owner's grant shares the file with as Editor. No user token is stored |
| Who can edit by hand | Every active member (Editor), shared by the email of their Google account |
| When it updates | A **"Update Google Sheets"** button in the group options, and an **"Also update Google Sheets"** checkbox when recording a settle-up payment, **checked by default** |
| Who keeps access | Active members only: a member who leaves the group **loses access** to the file |
| What it writes | Monthly totals only: a single tab named after the group, one row per month, one column per category plus fixed, variable and overall totals. Every update recomputes every month, from the group's first expense to the current one, from the expenses dated in that month. So an update on any day writes the current month so far, corrects past months whose expenses changed, and backfills the history |

## Ownership and auth

Service accounts have **no Drive storage quota** and cannot own files (Drive API docs: "Service accounts don't have storage quota and can't own files"). Without a paid Shared Drive, a person has to create the file. An earlier version of this doc had the admin create and share the file by hand. Now the app does it with a one-time user grant:

1. **Grant.** In the app, the member who connects Sheets is asked for the extra scope `https://www.googleapis.com/auth/drive.file`. The app calls `GoogleOneTapSignIn.requestScopes([...])` from `react-native-nitro-google-signin` (already a dependency), then gets an access token with `getTokens()`.
   - `drive.file` only covers files the app itself creates, and Google classes it as **non-sensitive**, so it needs no Google security review.
   - Sign-in itself is unchanged: the extra scope is asked for only when a member connects Sheets, not at login.
2. **Connect call.** The app sends that access token to `POST /v1/groups/{group_id}/sheets`. The backend first checks the token with Google's `tokeninfo` endpoint: the audience must be one of our OAuth client ids, the scope must include `drive.file`, and the email must match the caller. It then makes these calls with the token:
   - **Create** the spreadsheet (`spreadsheets.create`, title `Splitranch — <group name>`). It lands in the caller's My Drive and uses their storage quota.
   - **Share** it as `writer` (Drive `permissions.create`) with the service account, with `sendNotificationEmail=false`.
   - **Share** it as `writer` with every active member except the caller and members who opted out. These shares send Google's notification email, so members get the link.
3. **Write.** From here on the backend uses only the service account. It builds the table and writes every month. The user's access token is then dropped: it is never stored or logged.

Consequences:

- **No refresh tokens.** Nothing to encrypt or rotate, and no revoked grant to recover from. The token is used for one request and expires within the hour anyway. Because no refresh token is kept, the 7-day refresh-token expiry of an OAuth consent screen left in "Testing" mode does not matter here. The consent screen still has to be published, so other users can grant the scope.
- **The file survives the owner leaving the group.** The service account keeps writing as long as the file exists and stays shared with it.
- **New members are shared by the service account.** Drive editors can share by default. If the owner turns off "Editors can change permissions", that share fails, and the group sees an error asking the owner to share by hand.
- **The service account's email shows as an editor** of the file. That is expected, and the read-me tab mentions it.
- **Disconnect** (`DELETE /v1/groups/{group_id}/sheets`) only forgets the spreadsheet id: the file stays in the owner's Drive. Connecting again creates a new file.

Why not the other options:

| Option | Why not |
|---|---|
| Owner creates and shares the file by hand (the previous decision) | Fine for one group. The automatic flow costs one extra consent screen and removes every manual step |
| Store the owner's refresh token and write as them | Token lifecycle (revocation, encryption, owner leaves the group) for no gain over the service account |
| Shared Drive owned by a Google Workspace account | Paid (about €7/month); no paid services |
| Copy a template file | `drive.file` cannot read a file the app did not create. The layout is built in code instead, which also keeps it versioned in the repo |
| Apps Script bound to the sheet | Would need its own auth to call our API, separate deployment and quotas, and cannot be installed automatically in a new file |

## Spreadsheet layout

Based on the tab `2027` of the group's workbook, which has these columns: `Mes`, 16 categories (`Hipoteca` … `Otros`), `Total Gastos Fijos`, `Total Gastos Variables`, `TOTAL`, `AHORRO JULI`, `Comentarios`. The category columns are not copied from it: they come from the group's categories in the app.

The spreadsheet is created with locale `es_ES` and the group's time zone. Its tabs:

| Tab | Content |
|---|---|
| `Léeme` | What the file is, which columns the app fills (and that it overwrites them on every update), that the other columns are never touched, what the header colours mean, last update time, a link to the app |
| The group's name (e.g. `Ranchos`) | Header row, then one row per month across all years, oldest first (`enero-2026`, `febrero-2026`, …, `enero-2027`, …) |

The table tab is found by developer metadata on the sheet (`splitranch.table`), not by its title. When the group is renamed, the next update renames the tab. A member can also rename it by hand without breaking anything. Characters that Sheets does not allow in a tab title are stripped, and the title is cut to 100 characters.

### Columns of the table tab

| # | Column | Filled by | Header colour | Content |
|---|---|---|---|---|
| 1 | `Mes` | App | Dark grey | The month: a date (first of the month) shown as `enero-2027` (format `mmmm-yyyy`, locale `es_ES`) |
| 2… | One per **app category** (the 9 defaults: Ocio, Supermercado, Salud, Hogar, Seguros, Alquiler y servicios, Restaurantes y bares, Compras, Transporte) | App | Colour A | Total of the month's expenses in that category |
| … | One per **custom category** of the group | App | Colour B | Same |
| … | `Otros` | App | Colour A | Expenses with no category |
| … | `Total gastos fijos` | App | Totals colour | Expenses of the month whose category is *fixed* (see [Fixed and variable expenses](#fixed-and-variable-expenses)) |
| … | `Total gastos variables` | App | Totals colour | Expenses whose category is *variable*, and those without a category |
| … | `TOTAL` | App | Totals colour | All the month's expenses (= fixed + variable = sum of the category columns) |
| … | `Ahorro <name>`, one per member | **Members** | Manual colour | Never written by the app |
| last | `Comentarios` | **Members** | Manual colour | Never written by the app |

- **Default and custom categories are told apart by header colour** (A and B above). The `Léeme` tab gives the legend. Manual columns also get a pale fill in every cell, like the yellow cells of the old tab, so it is clear where members type.
- **Header names:** default categories use their Spanish name from the app's i18n (the database stores their English name and icon key). Custom categories use the name the group gave them. Members use their display name.
- **Category order:** the app's order (`sort_key`), defaults first, then custom ones in order of creation.
- **Amounts in euros:** written as numbers with the format `#,##0.00 €`, converted from integer cents. A category with no expenses in a month shows `0`.
- **Values, not formulas:** `TOTAL` and the two fixed/variable totals are written by the app, so they always match the database.
- **Personal expenses** (`split_type = personal`) are left out of every column, as they are from shared totals ([03](03-business-rules.md)).

### How columns and rows grow

- **A new custom category** adds a column. The new column goes after the last custom category column and before `Otros`. Earlier months show `0` in it.
- **An archived (deleted) category keeps its column**, so the record stays in the table. Its later months show `0`.
- **A renamed category or member** gets its header renamed. The column stays in place.
- **A new member** adds an `Ahorro <name>` column before `Comentarios`. A member who leaves loses access to the file, but their column stays, with what was typed in it.
- **Rows are created as months arrive.** The first update creates one row per month, from the month of the group's first expense up to the current month. Each later update appends the rows of any new months at the bottom, including the change of year (`diciembre-2027` → `enero-2028`). No rows exist for future months.

### Finding rows and columns: developer metadata

Members can reorder, insert, hide or rename columns and rows by hand. So the app never finds them by position or by header text. It finds them by **developer metadata**: hidden keys that Google keeps attached to a row or column when it moves. The Sheets API reads and writes these keys, and they are not visible in the UI.

| Attached to | Key | Value |
|---|---|---|
| Category column | `splitranch.category` | category id, or `none` for `Otros` |
| Total columns | `splitranch.total` | `fixed`, `variable`, `all` |
| Month column | `splitranch.month_col` | — |
| Savings column | `splitranch.savings` | member id |
| Comments column | `splitranch.comments` | — |
| Month row | `splitranch.month` | `2027-01` |

Each update reads all the metadata in one `spreadsheets.get`. It then:

1. **Plans structural changes** (`spreadsheets.batchUpdate`): the tab title, rows or columns that are missing, renamed headers, header colours and protection.
2. **Writes the values** (`values.batchUpdate`): only the cells of app-owned columns in month rows. Manual columns are never written or cleared.

If a member deletes a row or column the app owns, the next update creates it again (rows go back in month order, columns before `Otros` or before the manual columns).

App-owned columns and the header row get a **warning-only protected range** (`addProtectedRange` with `warningOnly: true`). Members can still edit them, but Google asks them to confirm first, and the next update overwrites the edit.

### When it updates

- **An update is not tied to a month.** It can run on any day. Each time, the backend groups **all** the group's expenses by the month of their date and writes every month's row. Example: a settle-up on 15 December 2027 writes December's totals for days 1–15. It also corrects November 2027 if expenses dated in November were added or edited after November's last update. A later update fills in the rest of December.

- The renderer is a pure function: `render_workbook(group_data) -> Workbook`. It returns the tab title, the columns in order (with their keys and header colours) and the values of each month. A second pure function diffs that result against the metadata read from the file and returns the API requests. Every update recomputes all months from the database, so writing twice gives the same result. A full update is only 2–3 requests, so it keeps no per-month hash. That also means it always restores the app-owned cells.

## Fixed and variable expenses

The totals `Total gastos fijos` / `Total gastos variables` need to know which kind each expense is. **Decided 2026-12-10 (revised the same day):** the category says it, and the expense has no field of its own.

- **`categories.cost_type`**, either `fixed` or `variable`. Every expense counts in the total of its category's type; an expense with no category ("Otros") is variable. It changes no split or balance: it is a label for the monthly totals only.
- **Default categories** have a fixed type that cannot change (`409 default_category_cost_type`): Insurance (Seguros) and Rent and Services (Alquiler y servicios) are fixed; Entertainment, Groceries, Healthcare, Home, Other, Restaurants and bars, Shopping and Transport are variable.
- **Custom categories** pick it in the create and edit form, **variable by default**. Changing it later moves all the category's expenses, past months included, to the other total at the next update.
- Migration 0016 adds the column and marks the default Insurance and Rent and Services of existing groups as fixed.

Why not a field on each expense (the first version, dropped before release): one more field in every expense form and in the assistant, for a choice the category already makes in almost every case. A group that wants both kinds in one area creates two categories (for example Hipoteca as fixed and Hogar as variable).

## Triggers

| Trigger | Who | How it runs |
|---|---|---|
| **"Update Google Sheets"** button in the group options | Any active member, once the group has a sheet | Inside the request (`POST /v1/groups/{group_id}/sheets/sync`). The user waits about a couple of seconds, and the app shows "updated" or the error |
| **"Also update Google Sheets"** checkbox when recording a settle-up payment, **checked by default** when the group has a sheet | Whoever records the payment | `POST /v1/groups/{group_id}/payments` accepts `sync_sheets: true`. The sync runs as a FastAPI background task after the payment commits, so a Google failure never fails the payment. The result shows as the group's Sheets status |
| Connect | The member who connects | The first full write (layout and every month since the first expense) runs right after the file is created |
| Member joins / leaves | — | Background task after the commit: share the file with the new member, or remove the permission of a member who leaves or is removed |

Nothing runs on a schedule: the free API instance sleeps, and there is no job queue ([01](01-architecture.md)). Two updates of the same group at once are harmless, because both write the same values. The backend still skips one that starts while another is running for that group (an in-process lock is enough while there is one API process).

## Storage

Columns on `groups`:

- `sheets_spreadsheet_id` (text, null when not connected)
- `sheets_owner_user_id` (who created the file, shown in the group options)
- `sheets_synced_at`, `sheets_error` (last successful update, last error code), for the status shown in the app

For fixed and variable expenses: `categories.cost_type` (`fixed` | `variable`, not null, default `variable`).

This is an API schema change (regenerate `packages/api-client`), but not money logic: `packages/domain` and the parity vectors do not change.

No table for the layout: the file's developer metadata is the map of rows and columns. Connecting and disconnecting are recorded in `history`. Updates are not recorded there: they change nothing in the group.

Build order (one migration per PR): first the fixed/variable category field (built: 0016), then Sheets.

## Quotas

Sheets API: 300 read and 300 write requests per minute per project, and **60 read and 60 write per minute per user per project**. The service account counts as one user for every group.

One update makes 1 read (`spreadsheets.get` with the developer metadata) and 1 `values.batchUpdate` with every month's app-owned ranges. When the tab title, rows, columns, headers or protection change, it also makes 1 `spreadsheets.batchUpdate`. With manual triggers, that leaves plenty of room.

## Errors and retries

- **Retryable (429, 5xx, timeouts):** exponential backoff with jitter, a few attempts within the request or background task, honouring `Retry-After`.
- **Lost access (403: unshared from the service account; 404: file deleted):** store the error and report it to Sentry. The app offers "Reconnect", which creates a new file.
- **Sheets never blocks the business flow.** Payments and expenses save whatever Google answers. The group options show "Sheets: updated <time> / error".

## Privacy

- Sharing gives every member each other's Google email address (Drive shows the editors). Connecting Sheets says so before the consent screen.
- Per-user opt-out ([08](08-security-and-privacy.md)): a member who opts out is not shared with. The file still contains the group's totals.
- The data lives in the owner's personal Google Drive, with no region guarantee (disclosed in the privacy policy).

## Testing

- Renderer: unit tests on `render_workbook`. Cases: month bucketing in the group time zone, personal exclusion, cents to euros, fixed + variable = total = sum of categories, archived categories, rows across a change of year.
- Diff: unit tests on the plan against a fake file. Cases: a new custom category column goes before `Otros`, a new member's column goes before `Comentarios`, a renamed category renames its header, moved or deleted rows and columns are found or re-created, manual columns are never in a write, a 429 is retried.
- Integration against a sandbox spreadsheet with a test service account: manual or nightly, not on every PR.

## Open questions

None. Decided on 2026-12-10:

- **One table tab named after the group**, not one tab per year.
- **A member who leaves loses access** to the file.
- **The settle-up checkbox is checked by default.**
- **History from before the app** (the `2021-2026` tab of the old workbook, with a different shape) is left out for now. Once the feature is built, the group "Ranchos" gets a one-off task to fill its sheet with that history. The first update already covers every month since the group's first expense in the app.
