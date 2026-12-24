# Switch affiliate platforms

Workspace owners and admins can connect Rewardful, FirstPromoter, Tolt or Dub
from **Import**. Enter the source credentials, review the discovered records,
then choose **Switch to Day 1**. The worker copies records in resumable pages;
there is no total record-count limit. Source accounts are read only. CSV and
JSON imports remain under **No API access? Upload exports**.

## Connect a source

Connect the same Stripe account first. Its mode determines the import's mode.
The connection form shows this prerequisite before asking for source credentials.
The connector generates an account label; FirstPromoter requires its actual
Account ID as well as its API key. Credentials are encrypted on the server,
never returned in status responses, and deleted when processing finishes.

| Source | Credentials and documented behavior |
| --- | --- |
| [Rewardful](https://developers.rewardful.com/rest-api/overview) | Company API secret using Basic authentication. Campaigns expose commission, duration, cookie and hold settings; the API omits first/last-click attribution, so the summary shows first click, Rewardful's default for new campaigns, and the owner can change it. A cap of at least as many payments as months ("12 payments within 12 months") copies as the months limit, since with at most one payment a month it never binds first; a tighter cap needs review. Only referrals that signed up or converted are read, not visitors. A pending commission isn't awaiting approval at Rewardful, it becomes due by itself at its `due_at`: one due after the switch imports pending until that date; one still pending past its date (held back by the campaign's minimum payout) is held for review. A confirmed PayPal or Wise email is kept as the importing company's own details for that promoter (see "Payout details" below). |
| [FirstPromoter](https://docs.firstpromoter.com/api-reference-v2/api-admin/authentication) | A v2 Bearer API key plus Account ID; key creation requires Super Admin or Admin Plus access. Campaigns, rewards and payouts are read alongside memberships (archived promoters included), links, referrals and commissions. Unsupported schedules and missing hold evidence stay available for review without stopping the import. Balances import when the commissions add up to FirstPromoter's own figure (see below). |
| [Tolt](https://docs.tolt.com/api-reference/authentication) | Secret Bearer API key for v2. Groups map to programs, and a group without its own website uses the program's. Simple percentage flows copy automatically; overlapping flows, overrides, product limits, unknown options and other unsupported conditions need review. Paid commissions are settled; refunded and rejected ones never become a balance; an unpaid commission already in a payout run is held back (Tolt has no payout API). Each partner's ID is kept as a code too, since Tolt credits `?ref=` with it. Disabled links aren't imported, and a link whose parameter the tracking script doesn't read is flagged. |
| [Dub](https://dub.co/docs/api-reference/introduction) | Workspace Bearer API key with read access. Its public API omits reward definitions, so confirm a matching destination program. Partners outside the program's largest reward group are held for review, since one program pays one rate. A commission Dub has put in a payout (`processed`) is held back. Keep hosted short links active or arrange redirects before retiring Dub. |

Discovery writes no affiliate memberships or money. The primary screen shows
counts, a live affiliate preview and one switch button. Missing attribution uses
the first-click default shown in the summary; explicit source settings and
previous owner choices are preserved. Advanced corrections stay under Import
details. Cutover is set on the server at the switch click. The source is refreshed:
every list is read again, but the per-record lookups (each affiliate's links
and payout details) are made only for an affiliate or link new since the
summary; the rest keep the summary's results. New or edited affiliates and
referrals are imported, but changed reward terms or unpaid balances require
renewed approval before financial writes.
Once an import has switched, each source program stays with the program it
was imported into: reading the source again never unlinks them, even when
the source's terms read differently, and a link lost earlier is restored
from the import's permanent record.
Destination terms are checked again during import. Reconnecting reuses the
account identity when source programs overlap. A native referrer already
imported under another account label requires reconciliation before a new
membership or opening balance is created.

FirstPromoter campaign rewards can depend on payment count, customer age,
products, billing intervals or multiple reward steps. These configurations
cannot be replaced with a flat destination rule through manual confirmation.
A single **tier** reward is different: its API description covers one tier
level only and doesn't match what it pays, so it's never copied, but the
company confirms a program with the terms it knows (the summary names the
reward as FirstPromoter shows it). Changed reward evidence clears the previous
program mapping and requires review. A promoter whose membership earns under
another reward than its campaign, whether or not FirstPromoter marks it
customized, is imported with that reward as their custom rate when it's one
reward that maps to a rule the way a campaign's does (the summary's approval
covers these rates too, so one changing before the switch returns to it).
Any other override (several rewards, or one that can't be copied) is paused
for review. A custom rate is only set when the import first creates the
affiliate's membership: one the company changed or removed since is left
alone. Unsupported records remain paused for
review while supported records import. No substitute commission rule is
invented.

FirstPromoter commissions are integer cents in the account's currency, which
the API doesn't name: a sale FirstPromoter didn't convert (its amount equals
the original) gives it. A commission on a converted sale is in that same
currency (FirstPromoter pays its rate of the converted amount), so once all
the commissions are read, it takes the one currency the unconverted sales
share; with none, or more than one, it stays unknown and its promoter's
balance doesn't import. Approved
and unpaid is owed; pending is held for the company's review here, including
what FirstPromoter flagged as suspected fraud or a self-referral and left in
its review queue (nothing held is paid until the company releases it, and
it can reverse what it would have denied); paid
and denied, and credits, points or free months, never become a balance. Each promoter's owed commissions must
add up to FirstPromoter's own `balances.current_balance`, or none of that
promoter's balance imports. A mismatch appears on the promoter's balance
record even when there are no unpaid commission rows. A campaign that
reports more due than its approved unpaid commissions can support also
blocks that promoter's balance. The import needs attention until a fresh
read reconciles the figures. A payout being processed or in an unknown
state holds back the commissions FirstPromoter lists in it. A pending
payout is FirstPromoter's next scheduled payment. The company must cancel
it there before confirming payouts are off to avoid paying twice.

For every source, clawbacks (negative commissions) net against what a
promoter is owed. Both summaries include these deductions. A change to the
net payable or held amount for a promoter, program or currency requires
fresh approval. This includes a change in how much is due now or on each
future date, even if the total stays the same. Clawbacks that exceed what
the promoter is owed block that promoter's balance.

### Discount codes, payout details and the referred customer's discount

**Discount codes.** Each source's affiliate codes are read (Rewardful
`affiliate_coupons`, FirstPromoter memberships' `promo_codes`, Tolt
`promotion-codes` on a partner, Dub `discount-codes`); archived, disabled and
inactive ones are left behind. After the promoters are imported, the
**codes** step looks each code up in the connected Stripe account and assigns
it to the affiliate only if Stripe has it as an active promotion code in the
connector's mode (docs/discount-codes.md). A code Stripe doesn't have, one
another affiliate already holds, or a key that can't read promotion codes
leaves a note on the promoter instead. New restricted keys are asked for
**Promotion Codes** and **Coupons** read access.

**Payout details.** Where the source says how a promoter is paid, a PayPal or
Wise email is kept for the importing company alone (`company_payout_details`):
it pays the promoter there until they share their own details, and no other
company ever sees or uses it (docs/payouts.md, "Whose payout details"). Rewardful: a confirmed PayPal or Wise, the login email when its own
field is empty. FirstPromoter: the selected PayPal or Wise method (else another
one added), read for promoters who've been paid, since the API lists methods
one promoter at a time. Dub: the PayPal email when PayPal is the default
method. Tolt's API has none. Bank details are never copied.

**The referred customer's discount.** A program can name a Stripe coupon
referred customers get (`customerCouponId`); the company's checkout applies it
when there's a referral, and the Tracking page shows how (with several
programs, `POST /v1/track/offer` says which coupon a referral gets, and its
program, as `Rewardful.coupon` and `Rewardful.campaign` did; see
`docs/tracking.md`). A Rewardful
campaign's `stripe_coupon_id` carries over to the program it creates. Dub sets
discounts per reward group and FirstPromoter's API doesn't say what its
referral coupon refers to, so those are set by hand.

After import, finish tracking and turn off source commission processing and
payouts. The completion screen saves **Done, payouts are off** to the server.
Until then, payout creation and settlement are held for that workspace and
Stripe mode. Every pending source must be confirmed; hiding an import does not
clear its hold. Existing subscriptions keep billing normally. Legacy pre-switch
confirmation flags do not bypass this final step. This confirmation does not
release balances held for missing financial evidence. Keep source tracking
running if destination programs still need review.

Unpaid amounts use integer minor units, kept separate by currency. Known
pending amounts become held opening balances, outside payable funds. An
approved commission the source hadn't made due yet (still in its hold period
there) comes across pending until its own due date, and only then becomes
owed: Rewardful and Tolt give that date. FirstPromoter gives each campaign's
due figure (`camp_<id>_pending_balance`, its "Due") but no dates; it pays the
oldest commissions first, so the newest beyond that figure are the ones not
due, each dated one hold period after it was earned. If the commissions don't
add up to the due figure exactly, none counts as due, so nothing is paid early;
one whose date has passed though the source still holds it becomes a held
balance for review. In-flight
or uncertain payouts require reconciliation. Held balances do not mature
automatically. In **Opening balance corrections**, enter reconciliation evidence
and confirm the amount is due and will not be paid by the source, then select
**Release held balance**. Release appends offsetting held and due entries;
refunds against pre-cutover opening balances need an explicit correction.

**Updating an import's balances.** When the import's rules improve (how a
source's not-yet-due commissions are dated, say), a finished import doesn't
need running again: **Update balances** on the Import page works out each
affiliate's opening balance again with today's rules, from the commission
records the import kept, and shows what would change before anything is
saved (`GET …/connectors/{id}/balance-update`). Applying it (`POST`, with the
preview's fingerprint) reverses a changed affiliate's balances and writes the
new ones, each under its own idempotency key; nothing is edited or deleted,
applying twice changes nothing, and a preview that no longer matches is
refused. Affiliates are left as they are when a held balance was released or
a balance reversed by hand, or when they've been paid out since the switch.
A change of owner offsets the former balance and credits the new one in the
same approved update, even across campaigns. A removed last sale appears as
a change to zero when the source confirms it. For FirstPromoter, a missing
commission list also needs a reported zero balance. Unreadable records and
unresolved payouts require reconciliation. If a change to an opening or
planned balance needs review, the other changes in the import wait too.
Review and apply these changes before confirming source payouts are off.
After confirmation, Update balances leaves the ledger alone.
Dating restores each commission's source status (kept as `sourceStatus`)
before working it out again, so it gives the same result every time;
FirstPromoter commissions dated before statuses were kept are left as dated.

Customers with supported terms and an explicit Stripe ID are verified against
the connected account. Eligible customers enter the existing billing catch-up
worker; unresolved profiles remain available for review. An application UID or
email is never taken as a Stripe ID: it only finds the one Stripe customer it
belongs to (see below). Existing Stripe subscriptions
keep billing normally. The switch asks whether affiliates should be emailed
when they earn: untick it to try an import out on a live Stripe account
without affiliates hearing from Day 1 Partner. The programs it imports then
have **Commission emails** off until the company turns it on in the program's
settings. Owners and admins receive an email after processing,
including when records still need attention. Failed imports can be retried or
hidden, and hidden imports can be restored.

The summary separates discovered customers from imported, active, queued and
pending-review customers. It also identifies commission records excluded from
known totals because their amount, currency or status is unresolved. Finishing
the data import does not verify website tracking; the result links to Tracking
for that remaining step.

The agent button copies instructions for the same MCP workflow. Configure
source credentials in the MCP process's local environment, not in chat.
Follow the [setup skill](../skills/day-one-partner-setup/SKILL.md) to replace
tracking and verify a referred payment in the company's application.

## Prepare an export-based switch

Choose the destination program and check its commission rule. Imported
customers will use this rule for future eligible payments. Separate programs
are needed when historical agreements have different rules.

Choose the cutover date and time with the dashboard calendar. It displays your
browser's timezone and converts the chosen time to UTC for the API. This field
is required: payments at or before that instant belong to the old platform,
so imported customers cannot earn duplicate commissions here for those payments.
Stop commission processing and payouts in the old platform at that instant,
export the final outstanding
amounts, and keep the exports as your audit record. Do not keep paying the same
balance in both platforms. Use the same import account label, Stripe mode and
cutover time for every batch from this migration.

The account label separates exports from different accounts on the old platform.
Choose a name such as `acme`; it is not a vendor-issued ID or an API key.
The dashboard defaults to `primary` when the label is blank. API requests still
supply this label as `sourceAccount`. Keep it unchanged for batches and retries.
The browser remembers account/program/mode/cutover settings, but not uploaded
files or AI credentials.

Connect the same Stripe account and mode before customer activation. Each reviewed
billing ID is retrieved from that connection. An application UID or email is not
a Stripe customer ID, even when it starts with `cus_`. This includes
FirstPromoter's `uid` and Tolt's `customer_id`. Prepared customer exports
must supply a Stripe ID explicitly. When a connected source supplies no
Stripe ID, the connector checks the following matches in order.

1. To the only Stripe customer a billing tool labelled with the source's ID for
   them. Chargebee, charging through Stripe, writes `Chargebee handle: <id>`
   into each Stripe customer's description, and FirstPromoter's UID is that
   same ID. Stripe can't search descriptions, so the switch's **Matching
   billing records** step reads the account's customers once, 100 a page, and
   only when some customer lacks a Stripe ID.
2. Else to the only customer in the connected Stripe account with the same
   email (Stripe compares it case-sensitively). A billing email such as
   `invoices@company.com` often differs from the one the customer signed up
   with, which is why the billing ID comes first.

Either way it is then verified like a supplied ID; no match or several stay in
Customer review. A customer who paid and then cancelled at the source is
matched the same way. A sign-up who never paid, or a cancelled customer
not found at the switch, can be matched when they become a Stripe customer
after the switch. A later email or billing label cannot replace a saved
billing identity or resolve ambiguity or a failed verification. These cases
stay in Customer review. Late matches require the same supported lifecycle and
referral dates as activation. A signup marked expired stays inactive and
visible in Customer review even without an expiry date. An unresolved
expiry date, unrecognized expiry flag or split also needs review before
attribution. Empty flags, false and zero do not indicate expiry. Late matches
keep the original cutover, first commissioned payment date and prior
payment count.
Rewardful commission history is captured even before a billing match. A
returning customer with a known referrer, a limited reward and no verified
history goes to Customer review. Otherwise an unmatched cancelled customer
stays in the cancelled group. Existing destination attribution is never
overwritten.

The tracker must replace the old platform's tracking and checkout handoff in
the company's application. Follow the [setup skill](../skills/day-one-partner-setup/SKILL.md),
then test the full referral and checkout journey before retiring the old setup.

## Export files

Upload each complete export. The dashboard sends the file in small parts and
the worker reads its rows without loading the entire file into memory. There
is no total record-count or file-size cap in this flow. Individual CSV records
are limited to 50 KB and JSON records to 1 MB with at most 20 nested levels.
Use stable source IDs for every retry. Promoters are processed before their
customers and balances, including when all three files are submitted together.

Drop each file into the matching export box, or choose **browse files**. The
worker reads its headers and shows the filename and record count. Clear or
replace a file before previewing if it belongs to another account or campaign.

Promoters:

```csv
id,email,name,status,codes,links
partner_1,ada@example.test,Ada Lovelace,approved,ada,https://company.example/?via=ada
```

`codes` and `links` accept `|` separated values in CSV and string arrays in JSON.
Imported codes may contain 1 to 64 letters, numbers, underscores or hyphens,
including an initial underscore or hyphen. Source codes, from exports or a connected platform, are stored
lowercase to match tracking; original link URLs stay unchanged. New code creation
keeps its existing 2 to 32 character rules. Unsupported codes stop the import. JSON exports from Rewardful can also use
`first_name`, `last_name`, `state`, and `links: [{token, url}]`.

Statuses are explicit. `active` and `accepted` become `approved`; `disabled`
and `suspicious` become `suspended`. Other supported values are `approved`,
`pending`, `rejected`, and `suspended`. Missing or unknown states require review.
Native Rewardful CSV exports support capitalized headers such as `ID`, `State`,
`First Name`, `Tokens` and `Links`. Multiple native tokens and links use commas
inside the CSV cell. FirstPromoter promoter exports support `default_campaign_state`,
`default_referral_link` and the JSON `all_referral_links` cell. Those links must
belong to the default campaign and have an unambiguous `ref`, `via`, `fpr`,
`fp_ref`, `deal`, `_from`, `_by` or `_go`
code. Up to 100 original URLs are retained. If the source omits a name, its email
is used as the initial display name. Select the matching source platform;
native FirstPromoter and Rewardful layouts identify source mismatches. Separate
source campaigns into their destination programs first.

FirstPromoter's default referral link identifies the campaign's referral
parameter. Additional links use that parameter even when another query value,
such as `ref`, is present. Original URLs stay unchanged. The preview shows the
`data-referral-param` attribute to add to the tracking script on the marketing
site and app. This makes the tracker use the campaign's parameter. Separate
campaigns with different parameters before importing them.

Existing accounts are reused by email without changing their name, password,
verification state or team access. New accounts remain unverified and can set
a password through Forgot password. Importing does not send bulk email.

Referred customers:

Upload native FirstPromoter referral CSVs unchanged. The importer preserves source
referral ID, optional email, application UID, referrer email/ID, referral token,
campaign, lifecycle and dates. Missing email, Stripe ID or commission history
does not block profile import. Referrer matches use the source account, imported
promoter and campaign; mismatches remain visible for review.

Rewardful referral JSON uses `affiliate.id`, `customer.id` or `stripe_customer_id`,
source state and lifecycle dates. The affiliate's own Stripe customer ID never
identifies the referred customer. A native Rewardful customer CSV fixture has
not yet been verified; use referral JSON or explicit column mapping.

After import, **Imported customers** lists saved profiles, source state and
outstanding issues. **Download customer issues** exports unresolved rows across
all pages for review. Select a customer, choose the original referrer in the
destination program and enter a verified billing crosswalk. Use application
records, trusted Stripe metadata or source invoice references; email alone is
not proof. **Verify and save review** checks the Stripe account and mode and
records the evidence and acting user. Reviews have revisions; a changed record
must be reviewed again before activation.

History can remain **Unknown** for compatible lifetime continuation. Once-only
and month-limited rules require the number of previously commissioned payments
and the first qualifying payment date, with source evidence. Verified zero has
an empty first payment date. Do not count all invoices or commission rows;
multiple commission rows can belong to one payment. Source conversion dates
are preserved separately. Review and activation use the affiliate's custom
reward duration when set, otherwise the program's duration. Changing a
destination rule rechecks history sufficiency. Catch-up also checks the
current custom or program duration before processing staged payments. If
history is now required, verify it in Customer review and retry activation.
The pending payment stays available for that retry.
History can be reviewed again without changing an activated customer's referrer
or billing identity; financial corrections require an operator.

**Activate commission attribution** queues durable catch-up through the connected
Stripe account. It reads paid invoices, one-off Checkout payments and stored
standalone captures verified against Stripe. It applies
post-cutover earnings in payment order, reconciles refunds/disputes and checks
stored events received while processing. Each cursor and next job is saved in
the same transaction as its work. A stored refund failure or dispute win still
applies when the withdrawal appears later in the event pages. Before releasing
holds, activation applies explicit withdrawals and reinstatements even if
the dispute is still open. An open status alone moves no money. A new
payment link for an award on the final pass sends activation back through
the refund and dispute listings before release. Retrying activation resumes
from the saved step.
Earnings stay held until catch-up completes and cannot be manually released
through commission review. Payments at or before cutover earn nothing new.

Stripe keeps charging existing subscriptions using their original schedules and
payment methods. Affiliate migration neither creates subscriptions nor charges
customers. Expired, cancelled, denied, split or unknown source terms stay visible
and inactive until a supported resolution is available. Complete source
extraction and unsupported agreements still require operator review.

The strict prepared customer contract remains available for existing API clients:

```csv
id,promoter_id,stripe_customer_id,referred_at,first_paid_at,commissioned_payments
referral_1,partner_1,cus_example,2025-01-01T00:00:00Z,2025-02-01T00:00:00Z,3
```

Background API clients select `customerImportMode: "profiles"` for native records;
omitting it preserves the prepared-data behavior. The dashboard selects profiles.

Final payable balances:

```csv
id,promoter_id,amount_minor,currency
balance_1,partner_1,12345,USD
```

Every opening balance from an export appears as due immediately unless its JSON
record explicitly sets `held: true`. This keeps it out of payouts until reviewed
and released. The optional flag must be a JSON boolean. Omit it for CSV.
Prepare a fresh preview for any balance upload staged before hold verification
was introduced. The worker refuses to post those earlier previews.
Prepare only final unpaid balances. Exclude unmarked pending or held money,
paid amounts and money committed to in-flight payouts. The importer does not
validate these source states or retain historical commission/sale references.

Amounts are positive integer minor units, as text. `12345` USD means $123.45.
Each currency stays separate; no exchange rate is applied. The default parser
requires `amount_minor`. A column named `amount` is ambiguous; map it explicitly
only after checking its unit. Decimal values are rejected. Use one final
opening snapshot per promoter, currency and Stripe mode, rather than importing
every historical commission or multiple snapshots. Negative source balances
need a separate accounting review and are not accepted by this importer.

## Match columns

The importer recognizes canonical names and common aliases such as
`affiliate_id`, `partner_id`, `ref_id`, `stripe_customer_id`, and `created_at`.
Export layouts vary. Override columns with a JSON mapping:

```json
{
  "promoters": {"codes": "my_referral_code"},
  "customers": {"promoterId": "affiliate.id"},
  "balances": {"amount": "outstanding_cents"}
}
```

Mapping values are exact CSV header names or dotted JSON paths. Values such as
money units, approval state and commission history still need validation.
Promoter/customer exports may need joining by their source IDs before upload
when the source report keeps identity, links and commission history separate.

Optional AI help supports a company-supplied Anthropic, OpenAI or OpenRouter API
key and a model ID the company can access. For OpenRouter, use `provider/model`
format, including a variant suffix when needed, and a model endpoint that supports
[structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs).
OpenRouter routes only to endpoints supporting the required request parameters.
Enter column names only. The selected service receives those names and the record
type; OpenRouter forwards them to a model provider. Customer rows are not sent. Keys are
used for a mapping request and cleared from the form afterwards. Request-only
keys are not saved in the database or browser storage. OpenAI requests disable
response storage.

Owners and admins can explicitly choose **Save connection** to verify and store
one encrypted key per provider in the workspace. Connected providers can be
replaced, set as default or disconnected. Removing the last connection does not
switch to a platform-owned key. A rejected replacement leaves the previous key
intact. Connection status never returns a saved key to the browser.

Choose **Load models**, then select or enter an accessible model ID. A successful
key check does not establish model access, quota or output compatibility. Errors
distinguish rejected keys, model access, rate limits/quota and provider outages.
Changing provider clears the entered key and model. Uploaded headers fill the
AI form automatically. Review the suggestion and choose **Apply mapping** to
update the import form. Editing relevant inputs hides an outdated suggestion.
AI cannot create missing customer IDs, decide money units, or commit an import.

## Preview and commit

Select **Preview import** to queue validation. The worker stages normalized
records and checks the full export, including conflicts across internal batches.
Preview does not create users, referrals or ledger entries. The dashboard shows
progress and recovers it when you reopen the page. Review the full counts and
currency totals, confirm the cutover, then select **Import records**.

The worker commits 50 records per transaction. Each saved cursor and next job
are committed with those records. Completed batches remain saved if a later
batch fails. Temporary failures retry automatically; if retries stop, **Retry
remaining records** resumes from the saved cursor. A file or ownership conflict
needs correction and a new preview; retrying the unchanged file cannot fix it.
Closing the page after queueing a preview or import does not stop the worker.

Use **Dismiss import** to hide failed or completed background cards. This keeps
uploaded files, progress, imported records and money unchanged. Dismissal is
saved in the workspace and survives page reloads. **Show dismissed imports**
lets an owner or admin review and restore them. Running imports stay visible.

Repeating identical source records is safe, including concurrent retries.
Changing a record that was already imported stops processing. Source accounts
must retain their stable labels: inventing a new account label to bypass a conflict
is not a correction. Existing customer attribution and other promoters' codes
are never reassigned.

## Preserve existing links

Company-site links using `?via=`, `?ref=`, `?fpr=` or `?deal=` continue to
work after installing the tracker, provided their codes imported successfully.
For custom Tolt parameters such as `partner`, set `data-referral-param="partner"`
and check that the old links do not also contain `via`. The tracker uses
`via` on those links so a stale custom value cannot redirect portal credit.
When Tolt supplies a code without a full link, the importer clears the
standard referral parameters on the program website before adding the
partner's code under the Tolt parameter.

Original URLs are kept with the imported promoter. Import history lists target
URLs for setting up old short-link redirects. Recognized links on the program's
site or subdomains retain their path and query parameters, paired with their
own imported code. Short-link fallbacks use the program's website; review their
intended landing page before configuring redirects.

A database import cannot take ownership of a competitor's domain. For Dub or
other hosted short links, keep the old redirect service active or configure
redirects on a domain the company controls before cancelling it. Existing
visitor cookies from the old tracker are not imported. Test a fresh referral,
existing referred customers and any cross-domain path before switching off the
old service.

Links keep working, but a new customer is credited only when the company's
checkout passes the referral to Stripe (`client_reference_id` or
`metadata.dop_referral`) or its sign-up is recorded. Swapping the script
doesn't change the checkout, which often still passes the old platform's
referral. So the switch screen's "Swap the tracking script" step completes,
and says the old script can go, only once Setup check has seen a referred
customer credited here; until then it says what the checkout still sends.

## Read the source again after the switch

A connected import can be read again once it has switched, while the old
tool still runs: the finish screen's **Read {source} again**, or
`POST …/connectors/{id}/refresh` with the source's key (and, for
FirstPromoter, the same Account ID). The key is asked for again because it
is deleted when an import finishes.

It reads the whole account with today's rules into a fresh summary and
stops at ready. Nothing moves until the company reviews the totals and
selects **Apply this update** (the switch action). Then:

- affiliates and customers new at the source come in; those already in are
  left as they are, except that an affiliate gets any code the source now
  has for them that they lack here (a link made since, or a Tolt partner's
  ID), unless someone else holds it, which is flagged;
- an affiliate whose balance was held back for reconciliation is tried
  again, so one that now adds up is imported;
- if a previous opening has changed, new balances also wait for **Update
  balances**. This keeps both sides of a transfer together even when the
  source gives the replacement commission a new ID.

The cutover stays the moment of the original switch, so balances remain "as
of" then and nothing earned here since is counted twice. The choice about
emailing affiliates is kept too. It is refused before the switch (start the
import over instead).

Once the old tool's payouts are confirmed off, what it says is owed no
longer decides anything here, but it can still be read again for people who
joined it since (its sign-up page may have stayed up): affiliates, their
codes and customers new there come across, while held balances aren't
tried again, no opening balance is imported, and payouts stay confirmed off.

## Tell your affiliates

Once an import has finished, the finish screen's third step, **Tell your
affiliates**, emails each approved affiliate it brought in that the program
has moved: their links keep working, they keep earning on the customers
they referred, and their dashboard is now the company's portal (its own
domain once that serves). It shows how many people it goes to and the
message first, and asks for a second click.

It sends from the company, one email per person (someone in two of its
programs gets one), and once per source account: the import is marked
told and the first page of emails queued in one transaction, then the
worker sends 50 at a time, each page's emails and the next page queued
together, so a retried page emails nobody twice. Affiliates who aren't
approved are left out; ones imported later, by reading the source again,
aren't emailed. `POST …/connectors/{id}/tell-affiliates` with
`{ "confirmed": true }` does the same.

## Confirm a held campaign after the switch

A campaign whose terms needed a person (no supported reward rule, say) is
held at the switch: its program, affiliates, customers and unpaid
commissions are saved but not imported. Its terms can still be confirmed
afterwards, on the finish screen or under Import details: choose the
program with matching terms (create one first if none matches), as before
the switch. This needs no access to the source, which may be cancelled by
then: the import runs its steps again over what it saved, so the
campaign's affiliates (with their codes), customers and the commissions set
aside for want of a program come across; everything already imported is
left as it is, and balances stay as of the cutover. It is refused once the
source's payouts are confirmed off, as reading it again is, so confirm held
campaigns before that.

## Correct an opening balance

Import history lists opening balances. Enter a reason and select **Reverse
this opening balance** to add an equal negative ledger entry. The original
entry stays unchanged. Retrying the reversal returns the same correction and
cannot subtract it twice. The reason and acting user are kept for audit.
Reversals update the company and promoter totals in the same Stripe mode.

A reversal does not delete customers, remove accounts or undo payments made
outside Day 1 Partner. Customer attribution stays fixed. If an incorrect
batch contains customer assignments, stop the cutover and have an operator
review it before enabling new commissions. Refunds against historical source
payments cannot be reconstructed from an aggregate opening balance; review
those separately instead of replaying old sales to manufacture commissions.

## API and verification

The dashboard uses these workspace-scoped routes through the generated client:

- `POST /v1/workspaces/{workspaceId}/migrations/uploads` to start an upload.
- `POST .../migrations/uploads/{uploadId}/parts` with sequential parts of up to
  64 KiB, then `POST .../complete` to queue inspection.
- `GET .../migrations/uploads/{uploadId}` for upload and inspection progress;
  `POST .../retry` resumes interrupted inspection of a saved upload.
- `POST /v1/workspaces/{workspaceId}/migrations/imports` with upload IDs and
  immutable configuration to queue a full preview.
- `GET .../migrations/imports` lists the latest 20 background imports;
  `GET .../migrations/imports/{importId}` returns one import's progress.
- `POST .../migrations/imports/{importId}/approve` with the exact preview
  `fingerprint` queues the import. `POST .../retry` resumes a failed job.
- `GET .../migrations/customers` for paginated source records and review counts.
- `POST .../migrations/customers/{customerId}/review` to verify billing/history;
  `POST .../activate` to approve the current revision and queue catch-up.
- `GET /v1/workspaces/{workspaceId}/migrations` for recent imports, opening
  balances and legacy link destinations.
- `POST /v1/workspaces/{workspaceId}/migrations/mapping` for optional AI help.
- `GET`/`POST /v1/workspaces/{workspaceId}/migrations/ai/providers` to list or
  explicitly connect workspace keys.
- `PUT`/`DELETE /v1/workspaces/{workspaceId}/migrations/ai/providers/{provider}`
  to choose a default or disconnect.
- `POST /v1/workspaces/{workspaceId}/migrations/ai/models` for model discovery.
- `POST /v1/workspaces/{workspaceId}/migrations/balances/{recordId}/reverse`
  with a correction `reason`.

History returns the latest 50 runs and up to 500 balances and link destinations.
Full provenance remains in `migration_records` and `migration_runs`.
The synchronous normalize, columns and preview/commit routes remain available
for existing clients, with their HTTP request-size limits. The dashboard uses
the background routes for exports of any record count.

Run focused API migration tests, worker imported-history tests, and the
Playwright `migrations.spec.ts` suite. They cover full preview and batch commits,
permissions, concurrent retries, exact amounts, mode separation, prior
commission history, account recovery, legacy-link destinations and append-only
balance reversals. AI provider tests use stub responses; live model access
requires the company's key and model.

Source references: [Rewardful affiliate fields](https://developers.rewardful.com/rest-api/affiliates/object),
[Rewardful referral fields](https://developers.rewardful.com/rest-api/referrals/list),
and [FirstPromoter referral-link parameters](https://help.firstpromoter.com/en/articles/9625829-how-to-set-up-postbacks-on-firstpromoter).
