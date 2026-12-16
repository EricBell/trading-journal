## v1.41.1 - 2026-12-16

### Bug Fixes
- **Test suite: fix 11 stale tests (issue #56)** — tests still assumed the pre-issue-#19 `file:row:...` `unique_key` format, the old `asset_type` error message (before FUTURES was added), and that a re-ingested fill with a changed price updates the existing row. The duplicate-detection fixtures, `test_pnl_engine` key/message assertions and the `test_signed_quantities` upsert test now match the current content-based key behavior. No production code changed; the full suite (278 tests) passes.

---

## v1.41.0 - 2026-12-16

### Features
- **Journal and notepad: preserve formatting when pasting rich text (issue #55)** — pasting formatted content (e.g. a table copied from an LLM chat window) into the EasyMDE editor previously inserted only the `text/plain` clipboard flavor, flattening tables into a single column of cells. A new paste handler (`static/js/rich-paste.js`) now detects `text/html` on the clipboard and converts it to Markdown via Turndown with the GFM plugin (tables, bold/italic, headings, lists, links, code), inserting it at the cursor. Plain-text pastes are unchanged. Stored format remains Markdown, so there is no schema or export change. Applied to both `/journal` and `/notepad` editors.
## v1.40.2 - 2026-10-17

### Bug Fixes
- **NinjaTrader import: Account column blank on Trades (issue #54)** — `NinjaTraderParser` only read the account from a column named `Account display name`, but some NinjaTrader exports label it `Account`, so no account was created or linked to the fills and the Trades tab showed `—`. The parser now accepts either header, and the Trades list falls back to the account number when the account has no name (as the filter dropdown and trade detail page already did). Re-upload an affected file to link its existing trades.

---

## v1.40.1 - 2026-09-24

### Bug Fixes
- **Trade notes editor: easy to write below the existing text (issue #53)** — the Notes editor on `/trades/<id>` is sized to an exact whole number of lines (issue #40), so text that filled the pane had no room below it: no scrollbar appeared yet, and a new line typed on the bottom row landed at or past the bottom edge with the cursor out of view. The editor now (1) always shows its vertical scrollbar, (2) lets you scroll about a third of the pane of blank space into view below the last line and keeps three lines of margin under the cursor while typing, (3) puts the cursor on a new empty line at the end when you click anywhere in the blank space below the text, and (4) moves to a new empty line when you press ↓ on the last line (in both cases a newline is only added if the last line has text).

---

## v1.40.0 - 2026-09-18

### Features
- **Notepad nav: split "New Entry" menu** — the navbar's Notepad item was a single link to `/notepad/`, so reaching the new-entry editor meant landing on the Notepad list first and then hunting for the "New Entry" button. It's now a split control: the "Notepad" label still links straight to the list, and a caret beside it opens a dropdown with "New Entry" linking directly to `/notepad/new`.

## v1.39.1 - 2026-09-13

### Bug Fixes
- **Multi-leg spreads with an expired leg never appeared in Trades (issue #47)** — `_expire_worthless_options` (`trading_journal/positions.py`) closed out expired option positions by updating only the `positions` row, with no corresponding `trades` execution row, and `_process_spread_trades` (`trading_journal/trade_completion.py`) required a close order's strike set to exactly equal the open order's before pairing them into a `CompletedTrade`. A spread where some legs closed manually and others expired worthless (e.g. an iron condor with the tested side bought back and the untested side expiring OTM) had no execution record for the expired legs and no matching close group for the rest, so it silently vanished from Trades entirely even though Positions correctly went flat. Expiration now inserts a synthetic `TO CLOSE` trade row for the expired leg, and spread matching accumulates close-side legs across tags/orders (manual + synthetic) until every open leg's quantity is accounted for, rather than requiring one close order to cover the whole spread at once. A one-time backfill was run to synthesize the missing closes for positions that expired before this fix existed, surfacing 31 previously-invisible legs across SPX, SPY, GM, NVDA, and PLTR and completing 168 trades that had never appeared in Trades.

---

## v1.39.0 - 2026-09-11

### Features
- **Favicon for browser tab (issue #46)** — the app had no favicon at all (no `<link rel="icon">`, no icon assets), so browser tabs showed a generic default icon. Added a light-themed "T" monogram (dark slate letter in a white circle with a light gray border) as `trading_journal/web/static/img/favicon.svg`, with `favicon.ico` (16/32/48px) and `apple-touch-icon.png` (180px) fallbacks generated from the same SVG source. `base.html` now links all three so the icon applies across every page.

---

## v1.38.0 - 2026-09-09

### Features
- **Backtest strategy types/underlyings: soft-deactivate + reactivate (issue #45)** — deactivating a `backtest_strategy_types`/`backtest_underlyings` entry from `/settings` was previously hard-blocked whenever any `backtest_runs` row referenced it, and there was no way to reactivate a deactivated entry at all. Deactivate now always succeeds (the flash message notes how many existing runs still reference it), and new `POST /settings/backtest-strategy-types/<id>/reactivate` / `.../backtest-underlyings/<id>/reactivate` routes restore an entry to active. This exposed two latent bugs in `routes/backtest.py`, both fixed as part of this work: the `/backtest` list built its strategy/underlying name lookup from active-only rows, so a run referencing a newly-deactivated entry would've displayed "—" instead of its real name; and the `/backtest/<id>` edit form's dropdown was built the same way, meaning a deactivated entry's `<option>` wouldn't exist at all — saving the form without touching that field would have silently reassigned the run to a different strategy type/underlying. Both dropdowns now include the run's current type/underlying even when inactive, marked "(inactive)". New test file `tests/test_backtest_deactivate_reactivate.py` covers both fixes plus the deactivate/reactivate round trip.

---

## v1.37.1 - 2026-09-09

### Bug Fixes
- **Backtest pages missing navbar/header (issue #44)** — `base.html`'s nav is gated on `{% if user %}`, and every other route passes `user=user` into `render_template()`, but `routes/backtest.py`'s three call sites (`index`, `new`, `detail`) never did despite already fetching `user = AuthContext.require_user()` in each view function. The Backtest Runs list, New Run, and Run Detail pages rendered with no site header/menu. All three `render_template()` calls now pass `user=user`.

---

## v1.37.0 - 2026-09-03

### Features
- **Position detail view: fill history for partial closes (issue #43)** — a SELL that reduces an open position without zeroing it out (a partial close) realizes real P&L but previously had zero visibility anywhere: it isn't part of any `completed_trades` round-trip (`completed_trade_id` stays `NULL` until the position returns to flat), so it never appeared on `/trades`, and `/positions` only showed one blended `Realized P&L` number with no way to see which fills produced it. Position rows on `/positions` are now clickable, linking to a new `/positions/<id>` detail page listing every fill for that position/account (from Tier 1 `trades`, chronological) with running quantity and per-fill realized P&L; fills that are part of a sealed round-trip link out to that `completed_trades` page, fills still awaiting a full close are labeled "still open." No changes to the Tier 2 completed-trades model — partial closes are shown as raw fill history rather than synthesized into fake completed trades, which would require guessing which entry lot pairs with which exit under average-cost accounting.

---

## v1.36.1 - 2026-09-03

### Bug Fixes
- **Position `closed_at` not reset on reopen, hiding open positions (issue #42)** — when a position fully closed to zero and later reopened (same day or later), `PositionTracker._handle_position_open` never cleared the stale `closed_at` timestamp from the prior close. The reopened position then matched neither the "open" filter (`current_qty != 0 AND closed_at IS NULL`, used by `/positions` and `get_open_positions`) nor the "closed" filter (`current_qty == 0`), so it disappeared from the Positions page entirely. Also fixed `opened_at`, which was similarly stuck at the *first* cycle's open time instead of the current cycle's. Both are now reset whenever a position reopens from flat. Existing affected positions were repaired by rescoping `PositionTracker.reprocess_positions_for_symbols` for the affected symbols (rebuilds from Tier 1 fills using the fixed logic — no hand-patched timestamps); one repaired position (GM) turned out to also be a since-expired option that the same bug had hidden from expiry processing, now correctly zeroed out with realized P&L booked.

---

## v1.36.0 - 2026-09-03

### Features
- **Trades page: single-date and date-range filters (issue #41)** — the `/trades` filter bar's relative-range dropdown (All time / 7d / 30d / 90d) now has two additional entries: "One date…", which reveals exactly one calendar-picker field so filtering to e.g. 5/29/26 doesn't require entering the same date twice, and "Date range…", which reveals start/end fields for an explicit span like 5/29/26–6/3/26. Reuses the date-range grammar already implemented (and unit-tested) for `/api/dashboard`/`/api/trades` — `DashboardEngine.parse_date_range()`'s bare-date and slash-range parsing — now extracted into a shared `trading_journal/date_range.py` module and wired into `/trades`'s `_build_trades_query()` in place of the old `Nd`-only inline check. The existing `range` query param and its threading through sort links, pagination, and trade-detail prev/next nav is unchanged; the dropdown's visible options are a UI mode selector, with a hidden field composing the actual submitted value via vanilla JS (no new date-picker library — matches the existing native `<input type="date">` pattern from the dashboard page). Reloading a filtered URL directly correctly restores the dropdown/date-field state instead of resetting to "All time."

---

## v1.35.10 - 2026-08-24

### Non-Feature Changes
- **Document the issue #30 cleanup and local backup workflow in `docs/OVERVIEW.md`** — added §5.11 as a recovery note (same style as §5.10) capturing the three classification pitfalls found during the historical duplicate-fill cleanup (scope duplicate detection per `user_id`; `qty` sign isn't a reliable grouping key on its own; which duplicate to keep must respect `account_id` continuity with the position's OPEN/CLOSE siblings, not just recency). Also documented `tools/psql/psql.py`'s backup usage and, in §9 Infrastructure, an explicit caution that `docker exec rm` on this project's app container deletes real host files (the container bind-mounts the project root with no isolation) — the mistake that deleted this cleanup's own backup snapshots mid-task.

---

## v1.35.9 - 2026-08-24

### Non-Feature Changes
- **Historical duplicate-fill cleanup (issue #30)** — production data only, no code changes to the app itself. Re-derived the duplicate-row investigation from #30 (the original per-group output wasn't saved anywhere durable) and removed 118 duplicate `trades` rows total: 108 from the originally-scoped cross-file pattern (grown from the issue's original 102-row estimate since more trading activity accumulated in the interim; also caught `MES` NinjaTrader futures exports duplicating the same way Schwab CSVs did) plus 10 more from a second pattern the first pass missed — the same physical fill stored with opposite `qty` sign conventions across two files, which exact-tuple grouping didn't catch. `completed_trades`/`positions` reprocessed for all 20 affected symbols; the one annotation with real content (UCAR) reverified intact post-rebuild. Full details, including a keep/drop mistake caught via `account_id` continuity checks before it could cause harm, in the issue's closing comment.
- **Add `/backups/` to `.gitignore`** — `tools/psql/psql.py`-generated local DB backup snapshots (used during the #30 cleanup above) aren't meant for version control; without this they'd show as untracked and risk being accidentally committed.

---

## v1.35.8 - 2026-08-24

### Non-Feature Changes
- **Additional test coverage for issue #31's cross-file dedup fix** — a coverage review after v1.35.7 found two untested branches: (1) legacy NDJSON records with no `source_file` field, where the fix's per-file occurrence scoping needs to degrade safely to the old whole-batch-scoped counter rather than erroring or producing false cross-file-duplicate reports, and (2) re-uploading the same 2-file overlapping-export batch a second time — the actual real-world scenario the issue protects against — which needed to update the same 2 rows in place rather than drift or duplicate. Added `test_legacy_records_without_source_file_degrade_to_batch_scoped_dedup` and `test_cross_file_batch_reupload_stays_idempotent` to `tests/test_duplicate_fills.py`; both pass, full suite shows no new failures (242 passing, same 16 pre-existing unrelated failures as before).

---

## v1.35.7 - 2026-08-24

### Bug Fixes
- **Fix: batch upload could recreate duplicate-fill corruption from overlapping export files (issue #31)** — `_disambiguate_unique_key`'s occurrence counter (added in issue #25 to keep genuinely-distinct same-second/same-price partial fills from colliding on `unique_key`) was scoped to the whole upload batch. If two different files in one batch both contained the same real execution — the exact `TradeActivity.csv` + `TradeActivity-ind.csv` overlapping-export pattern behind issue #30's historical corruption — the second file's copy looked like "one more genuinely distinct occurrence" instead of "a redundant copy of what file A already contributed," and got inserted as an extra row. Occurrence counting is now scoped per source file (`NdjsonRecord.source_file`), with the occurrence *index* shared across files: the first file to report occurrence N of some content-key claims the final key, and any other file's own occurrence N of the same content reuses it instead of minting a new row. A batch with 2 files × 2 identical fills each now collapses to exactly 2 rows instead of 4. `ingest_records`'s return dict, the web upload flash message, and the `ingest csv` CLI output all now surface a `cross_file_duplicates_skipped` count when this happens. 3 new tests added to `tests/test_duplicate_fills.py` covering the cross-file collapse, the multi-lot-preserved-across-files case, and a same-file regression guard. Note: this closes the code gap only — the 102 already-corrupted rows described in issue #30 are still present in production and need the separate cleanup pass described there.

---

## v1.35.6 - 2026-08-21

### Bug Fixes
- **Fix: trade notes editor still clipped the last visible line after the v1.35.5 fix (issue #40)** — v1.35.5's `setSize()` change fixed CodeMirror's internal scroll state, but two more issues kept the clipping visible: (1) EasyMDE's `minHeight: '200px'` construction option applies a CSS `min-height` to `.CodeMirror-scroll` independent of `cm.setSize()`, so whenever the computed pane height came out below 200px, the scroll region was forced 20+px taller than the wrapper CodeMirror knew about internally, re-exposing a sliced extra line; removed the option now that `fitNotesEditor()` enforces its own minimum. (2) The pane height was never aligned to a whole number of text lines, so unless the computed height happened to divide evenly by the line height, the last visible line was always partially sliced at the boundary — indistinguishable from missing/broken text even though the rest was one scroll away. `fitNotesEditor()` now measures the actual rendered line height and the `.CodeMirror-lines` top inset, and rounds the pane height down to the nearest whole line before calling `setSize()`, so the pane only ever shows complete lines. Verified via a live Playwright repro against the running container (fresh page load with pre-existing overflowing notes, live typing, and window resize) — sizing remains load/resize-only with no content-driven auto-grow.

---

## v1.35.5 - 2026-08-21

### Bug Fixes
- **Fix: trade notes editor could clip text at the bottom before a scrollbar appeared (issue #40)** — `fitNotesEditor()` in `trades/detail.html` sized the EasyMDE (CodeMirror) pane by mutating `.CodeMirror`'s inline `style.height` directly on page load and window resize. That raw style mutation doesn't reliably force CodeMirror to recompute its internal scroll/viewport measurements, so the outer pane could be height-constrained while the internal scroller hadn't been told it needed to scroll — clipping newly typed text at the bottom until some later event happened to trigger a `refresh()`. Switched to CodeMirror's own `setSize()` API, which recalculates that internal state as part of the resize, so the scrollbar engages immediately as content overflows. Sizing is still driven only by page load and window `resize` — the pane does not auto-grow or auto-shrink as notes content changes.

---

## v1.35.4 - 2026-08-18

### Bug Fixes
- **Fix: Account Statement re-import after the v1.35.3 price-sign fix orphaned a duplicate trade row and dropped a completed trade (issue #39)** — `trades.unique_key` includes `net_price`, so a row ingested by the pre-fix parser had the old (wrong-sign) price baked into its dedup key. Re-importing the same file after the fix computed a different key for that same physical fill, so the UPSERT inserted a new correctly-signed row instead of replacing the stale one — leaving both in the table. The extra phantom quantity from the stale row prevented `TradeCompletionEngine`'s running-quantity grouping from ever returning to exactly zero for that round trip, so no `CompletedTrade` was created for it and one of two WETO trades silently vanished from `/trades`, with no warning logged. Recovered by deleting the orphaned stale row and re-triggering the existing symbol-scoped reprocessing pipeline (re-upload) — no application code changed. Documented as a recovery note in `docs/OVERVIEW.md` §5.10 since any future fix to a value feeding `unique_key` will hit the same one-time transition cost on re-import of already-ingested data.

---

## v1.35.3 - 2026-08-18

### Bug Fixes
- **Fix: Account Statement import could ingest a sign-inverted STOCK/ETF price (issue #38)** — Schwab's Account Statement export aggregates same-timestamp partial fills into one "Account Trade History" summary row, computing that row's price as `total cash flow / signed qty`. Cash flow and signed quantity use opposite sign conventions (BUY: cash negative, qty positive; SELL: cash positive, qty negative), so the quotient is always negative regardless of trade direction — a real per-share stock/ETF execution price is never negative. `build_order_record()` now corrects this by taking the absolute value for `STOCK`/`ETF` fills and logging a warning (`price_sign_corrected`/`net_price_sign_corrected` added to the record's `issues` list), instead of silently ingesting the bad value into `trades` and corrupting the derived `completed_trades` P&L. Option premiums are unaffected — they can legitimately be negative (net debit). The daily "Today's Trade Activity" export never aggregates fills this way, so this only affects Account Statement imports.

---

## v1.35.2 - 2026-08-13

### Bug Fixes
- **Fix: vertical spread trade_type (LONG/SHORT) inverted for credit spreads (issue #37)** — `_create_spread_completed_trade()` derived a spread's directional label from whichever leg happened to be `BUY`, applying the single-leg rule ("BUY PUT = SHORT") to that one leg regardless of which leg actually drove the position's net exposure. This produced the right answer for bull call and bear put (debit) spreads but inverted bull put and bear call (credit) spreads — e.g. a bull put credit spread (sell higher-strike put, buy lower-strike put as protection — bullish, profits as the underlying rises) was labeled `SHORT`. `trade_type` is now derived from the spread's net debit/credit sign combined with option right, mirroring the single-leg convention (`entry_avg_price`), so all four vertical spread combinations resolve correctly. This also fixes Grail plan matching for the affected trades — `find_grail_match()` filters candidate plans by `entry_direction = trade_type`, so a mislabeled trade silently failed to match an otherwise-correct plan. Existing spread trades were corrected via a full `completed_trades` rebuild (a fully-derived tier, no data migration needed).

---

## v1.35.1 - 2026-07-30

### Bug Fixes
- **Fix: "Attach to Trade" candidate list showed wrong opened/closed times (issue #36)** — `opened_at`/`closed_at` on `completed_trades` come from the broker's `exec_time`, which is already recorded in exchange/local time, not naive UTC. Every other view (trades list, trade detail) renders these fields as-is. `match_picker()` in `routes/notepad.py` incorrectly ran them through `_to_user_tz()` — the helper meant only for naive-UTC server timestamps like `created_at` — shifting an already-local time by the UTC offset a second time. The candidates' `opened_at`/`closed_at` are now passed through unconverted, consistent with the rest of the app.

---

## v1.35.0 - 2026-07-30

### New Features
- **Notepad editor: insert-timestamp button (issue #35)** — a new toolbar button (clock icon) in the notepad entry editor (`/notepad/new`, `/notepad/<id>`) inserts a newline, the current time as 4-digit HHMM, and a single trailing space at the cursor position, then leaves the cursor ready to type immediately. Lets a trader add several timestamped updates to one entry (entry thesis, mid-trade adjustment, exit note) instead of creating a new entry each time. Time is computed client-side via `Intl.DateTimeFormat` using the user's configured timezone, consistent with how notepad timestamps are displayed elsewhere. Notepad-only for now — the Journal editor uses the same EasyMDE component but wasn't in scope for this issue.

---

## v1.34.2 - 2026-07-29

### Bug Fixes
- **Fix: Notepad card on the trade detail page showed raw UTC timestamps instead of the user's local time (issue #33 follow-up)** — found via a browser-driven check of the notepad feature: the same notepad entry showed "21:36" on its own page and in the merged annotate notes, but "01:36" (raw UTC) in the trade detail page's Notepad card and "Attach existing note" dropdown, a 4-hour discrepancy. `routes/trades.py`'s `detail()` was passing raw `NotepadEntry` ORM objects straight to the template instead of converting `created_at` to the user's timezone the way `routes/notepad.py` and `routes/journal.py` already do. Both lists are now converted via the same `_to_user_tz` helper before rendering.

---

## v1.34.1 - 2026-07-29

### Testing
- **Fix: tests constructed `CompletedTrade` with columns that live on `TradeAnnotation` (issue #34)** — `test_completed_trade_model_creation` and 8 tests in `test_dashboard.py` passed `setup_pattern_id`/`trade_notes` directly to the `CompletedTrade` constructor. Those columns moved to `TradeAnnotation` when it was split out as a separate table (§4 of OVERVIEW.md); SQLAlchemy's declarative constructor rejects unknown kwargs, so these tests errored out before running anything, meaning the dashboard engine wasn't actually under test. Both fixtures now create a `TradeAnnotation` row (linked by `completed_trade_id`) instead, matching how `DashboardEngine._calculate_pattern_metrics` actually reads pattern data (`trade.trade_annotation.setup_pattern_rel`). No production code changed.

---

## v1.34.0 - 2026-07-29

### New Features
- **Trade Notepad — pre- and post-trade note capture (issue #33)** — a new `/notepad` section lets you jot thoughts about a trade in real time, before the CSV import that materializes it into `completed_trades`. Entries are stored independently in a new `notepad_entries` table (optional symbol/account, markdown body) and can later be attached to a materialized trade — from either the notepad entry itself (`Attach to Trade…`) or from the trade's detail page (`Attach existing note`). Attaching is an append, not a link: the entry's text is merged into that trade's existing `trade_annotations.trade_notes` field (the same field the annotate form edits), with a timestamped separator, so multiple pre-trade entries and any post-hoc annotate-page notes accumulate into one place per trade. The existing "add notes after the fact" workflow on the annotate form is unchanged. `_get_or_create_annotation`'s natural-key resilience (symbol + opened_at) was factored out into a shared `annotation_service.py` module and reused by the new merge logic, so a `completed_trades` rebuild can't orphan a matched note.

---

## v1.33.8 - 2026-07-22

### Bug Fixes
- **Fix: same-second, same-price partial fills collapsed into one row (issue #25)** — `unique_key` (`exec_time:symbol:side:qty:net_price`) has no row/sequence component, so when a multi-lot order fills as several separate partial executions sharing identical second-resolution timestamp, side, quantity, and price, they all produce the same key. The ingester's `ON CONFLICT DO UPDATE` UPSERT then silently overwrote the first fill with the second instead of inserting a new row, losing one of the real executions with no error. This under-counted closed quantity and left positions showing open when they were actually flat. `NdjsonIngester._insert_records_with_tracking` now disambiguates same-content fills within a batch by occurrence order — the first occurrence keeps the bare key, later ones get a `:1`, `:2`, ... suffix — which preserves idempotent re-upload behavior (issue #19) while no longer discarding legitimately distinct simultaneous fills. **Recovery:** re-upload the affected CSV; the previously-dropped fill will now insert instead of colliding, and a follow-up trade-completion/position reprocess for the affected symbol will pick it up.

---

## v1.33.7 - 2026-07-21

### Bug Fixes
- **Fix: stale spread tags from the issue #20 parser bug could survive re-ingestion and keep corrupting P&L (issue #23)** — trades ingested before the v1.33.5 parser fix carry a bad `spread_order_tag`/`spread_type` in the database. Re-uploading a corrected CSV under the fixed parser didn't clear it, because the ingester's `ON CONFLICT DO UPDATE` never refreshed those two columns on an existing row — only `exec_timestamp`, `net_price`, `realized_pnl`, `account_id`, and `processing_timestamp` were refreshed. Every reprocess kept routing the affected fills through the multi-leg spread-matching path using the old tag. `spread_order_tag` and `spread_type` are now included in the UPSERT's update set, so re-ingestion can correct previously-wrong classification.
- **Fix: multi-leg spread matching could fabricate wrong P&L on a partial close** — `_process_spread_trades` paired open/close spread orders positionally via `zip()` without checking that quantities matched. When an order was only partially closed (e.g. 2 contracts opened, 1 closed), the mismatched pair was still completed using the open leg's quantity as the divisor, producing an inflated exit price and P&L instead of leaving the position open. Mismatched-quantity pairs are now skipped (logged, left unlinked) rather than fabricated; partial closes across multiple spread orders are not yet supported.
- **Recovery:** one-time data cleanup was applied directly (clearing stale tags on affected trades and rebuilding `completed_trades`/`positions` for the affected symbol). No general re-import is needed, but any other trades still carrying a stale tag from before v1.33.5 will only self-heal on their next re-upload now that the UPSERT fix is in place.

---

## v1.33.6 - 2026-07-20

### Testing
- **Fix: test suite silently ran against the production database instead of the test database (issue #21)** — `tests/conftest.py`'s `db_engine` fixture reconfigured the `db_manager` module-level object directly (`db_manager._engine = ...`), but `db_manager` is a lazy-loading proxy whose attribute *reads* forward to the real `DatabaseManager` singleton while attribute *writes* only shadowed the proxy itself, never touching the singleton. Any test that exercised code going through `db_manager.get_session()` (e.g. `TradeCompletionEngine`) was therefore silently reading/writing the real production database rather than the test database, producing confusing "0 results" failures. The fixture now resets the real singleton via `get_db_manager(config=..., reset=True)` so `db_manager.get_session()` correctly resolves to the test database. Fixes 17 previously-failing tests in `test_options_trade_completion.py`, `test_trade_filtering.py`, and `test_signed_quantities.py`. No production code changed.

---

## v1.33.5 - 2026-07-20

### Bug Fixes
- **Fix: wrong P&L when scaling in/out of a single-leg option position (issue #20)** — the CSV parser treated any non-null value in the broker's `Spread` column as proof of a real multi-leg combo order, but Schwab/ToS also puts non-combo sentinel values there (`SINGLE` for single-leg options, `STOCK` for equities). Fills tagged this way were routed through the multi-leg spread-matching path instead of the correct per-cycle averaging path, which pairs open/close fills positionally via `zip()` — mismatching quantities and silently dropping any leftover fill when the number of opening and closing orders differed. This produced wrong, split completed trades (and sometimes fully orphaned fills with no P&L at all) whenever a position was opened and/or closed across more than one order. `SINGLE`/`STOCK` are now excluded from spread detection so these fills flow through the existing correct averaging path. **Recovery:** re-run a full trade-completion reprocess to rebuild `completed_trades` from your existing fills — no re-import needed.

---

## v1.33.4 - 2026-07-10

### Bug Fixes
- **Fix: duplicate fills on overlapping CSV uploads (issue #19)** — `unique_key` was built from the source filename and row index, so the same fill imported from two different CSV files (e.g. overlapping date-range exports) produced two different keys and both rows were inserted, doubling quantities and P&L. The key is now content-based: `exec_time + symbol + side + qty + net_price`, matching the documented design in OVERVIEW.md. **Recovery:** delete all existing imported data and re-import your CSV files with this version.

---

## v1.33.3 - 2026-06-16

### Performance
- **Symbol-scoped completed trade rebuild on upload (issue #18)** — CSV upload now calls `reprocess_completed_trades_for_symbols` instead of the full `reprocess_all_completed_trades`. Only completed trades for symbols present in the uploaded file are deleted and rebuilt, matching the pattern already used for position reprocessing (§5.3). Measured improvement: `completed_trade_rebuild` dropped from ~9.2 s to sub-second on a 307-trade history when uploading a 1-symbol file.

---

## v1.33.2 - 2026-06-16

### Bug Fixes
- **CSV parser: handle new Schwab "Amount" column in Filled Orders header** — Schwab added an "Amount" column between "Net Price" and "Price Improvement" in the Filled Orders section header. The section-detection regex now accepts `Amount` as optional (`(?:Amount,)?`) so both old and new CSV formats are recognised. Previously, any CSV with the new header format produced 0 parsed fills.

---

## v1.33.1 - 2026-06-04

### Docs
- **Backtest tracker docs + wiring complete (issue #17)** — `docs/OVERVIEW.md` updated: four new tables added to §4 schema table, backtest list and detail routes added to §7 feature inventory, `backtest.py` and updated `settings.py` added to §11 file map, migration pointer updated, version header bumped. Blueprint and nav link were wired in issues #14–#16.

---

## v1.33.0 - 2026-06-04

### Features
- **Backtest settings integration (issue #16)** — `/settings` now has two new management cards: **Backtest Strategy Types** and **Backtest Underlyings**. Each card shows all entries with run count, inline rename (Save), active/inactive badge, and Deactivate button (disabled when runs reference the entry). Six new routes under `/settings/backtest-strategy-types/` and `/settings/backtest-underlyings/`.

---

## v1.32.0 - 2026-06-04

### Features
- **Backtest create/edit/delete (issue #15)** — `/backtest/new` and `/backtest/<id>` with full two-section form (Parameters + Results), EasyMDE notes editor, inline "Add new…" for strategy type and underlying (auto-seeds defaults on first use), entry style enum selector, status (draft/complete). Leg Management Rules section on the detail page: inline add form, per-row edit (expand-in-place) and delete. Delete run with modal confirmation. Dirty-state tracking disables Save until a field is changed.

---

## v1.31.0 - 2026-06-04

### Features
- **Backtest list page (issue #14)** — `/backtest` route with filter bar (strategy, underlying, entry time, spread width), sortable columns (strategy, underlying, entry time, width, DTE, trade count, win rate, profit factor, avg P&L, total P&L, date range), summary stat cards (best win rate, best profit factor, avg win rate across filtered runs), status badges (draft/complete), pagination with per-page persisted to session, and a "New Run" button. **Backtest** nav link added between Journal and Tools.

---

## v1.30.0 - 2026-06-04

### Features
- **Backtest Results Tracker — DB schema (issue #13)** — adds four new tables: `backtest_strategy_types` (user-managed dropdown for spread strategy names), `backtest_underlyings` (user-managed dropdown for underlying instruments), `backtest_runs` (one row per backtest experiment with full parameter set + aggregate results, `entry_style` enum, and `status` draft/complete), and `backtest_leg_rules` (child table for structured per-leg early-exit rules such as "close long legs when premium ≤ $0.05"). Migration: `2026_06_04_backtest_runs`.

---

## v1.29.0 - 2026-05-29

### Features
- **Annotation indicator on trade rows (issue #12)** — trades list now shows a blue left-border stripe on any row with at least one annotation field filled in (pattern, notes, source, stop, ATM, exit reason, or strategy). Also fixes the previously broken Pattern column display (pattern name and ✎ notes icon were always blank due to accessing the wrong attribute on the model).

---

## v1.28.0 - 2026-05-29

### Features
- **Managed ATM Engaged dropdown** — the "ATM Engaged" field on the trade annotation form is now a user-managed dropdown, matching the pattern of Setup Patterns and Setup Sources. Values can be added, renamed, and deactivated in Settings. Existing annotations with legacy hardcoded values (`not_used`, `entry_only`, `full_session`) are automatically migrated to named options. The dropdown supports inline "Add new option..." creation directly from the trade detail page.

---

## v1.27.2 - 2026-05-22

### Features
- **Upload performance logging (OpenObserve)** — the CSV ingest pipeline now emits structured timing events to an external OpenObserve instance, making it possible to see exactly how long each stage takes: `csv_parse`, `record_validation`, `bulk_upsert_trades`, `position_rebuild`, and `completed_trade_rebuild`. Off by default; enable with `UPLOAD_PERF_LOGGING_ENABLED=true` and the `OPENOBSERVE_*` env vars. If OpenObserve is unreachable, uploads continue normally — logging is fire-and-forget with a 1-second timeout. A summary event (`upload_complete`) includes `total_elapsed_ms`, `slowest_stage`, and counts for the full upload. See `docs/openobserve-upload-logging.md` for setup and query examples. A ready-to-use `docker-compose.openobserve.yml` is included.

---

## v1.27.1 - 2026-04-21

### Bug Fixes
- **Spread representation rework** — a vertical spread is now stored as one `CompletedTrade` (not one per leg). All four leg executions link to the single row. Dashboard metrics (trade count, win rate, equity curve, win/loss donut) are correct by construction. The trades list shows `$7110/$7105 PUT` notation; the detail page lists each leg with its side. The v1.27.0 `spread_siblings` workaround is removed.

---

## v1.27.0 - 2026-04-21

### Features
- **Options spread support (vertical put debit spread)** — Schwab CSV multi-leg orders (parent row + continuation row) are now fully ingested. Each leg is stored as a separate execution with its individual leg price (not the spread-level net price), producing correct per-leg P&L. Completed trades that are legs of the same order are linked via `spread_group_id`. The trades list shows a **SPREAD** badge on linked legs; the trade detail page shows a "Spread" card listing the sibling leg(s) with their P&L and a combined P&L row.

---

## v1.26.12 - 2026-04-08

### Features
- **Grail Plan Browser: stats refresh after batch completes** — the Analyzed / Entry reached / Success / Failure / Inconclusive badges now update automatically when a batch run finishes (via a lightweight `/admin/grail-plans/stats` JSON fetch). No page reload needed.

---

## v1.26.11 - 2026-04-08

### Bug Fixes
- **Grail batch crash: `chk_gpa_outcome` constraint violation** — `'invalid'` was not in the DB check constraint for `grail_plan_analyses.outcome`. Added migration `2026_04_08_gpa_invalid_outcome` to expand the constraint and updated `models.py` to match.

---

## v1.26.10 - 2026-04-08

### Bug Fixes
- **Grail batch: '?' outcome now shows a real label** — plans that failed before analysis (plan not found in grail_files, or entry zone columns NULL) returned no `fetch_status`, causing the log to display `?`. These cases now return a descriptive `fetch_status` (`plan_not_found` or `no_entry_zone`), so the log shows the actual reason.
- **Grail batch: plans with no entry zone no longer retry endlessly** — `invalid` outcome is written to `GrailPlanAnalysis` for plans where `entry_low`/`entry_high` are NULL. Subsequent batch runs skip these plans (same as `success`/`failure`/etc). The Grail Plan Browser shows a "no entry zone" badge. `plan_not_found` (grail DB unreachable) is still treated as transient and retried.

---

## v1.26.9 - 2026-04-07

### Bug Fixes
- **Grail batch: "Stream error: network error" truly fixed** — previous keep-alive approach (re-sending SSE events every 10s during server-side `time.sleep()`) failed because gunicorn/kernel buffered the events and they never reached the browser. Root fix: the server no longer sleeps at all. Each HTTP request processes one sub-batch of up to 5 plans and closes immediately, returning `elapsed_secs` in the `complete` event. The client uses `setTimeout`/`setInterval` for all inter-batch waiting — no connection is held open during the wait. The stream can never time out.
- **Grail batch: rate-limited plans no longer skipped** — `analyzed_ids` now excludes rows with `outcome='no_data'` so plans that were previously stopped by a 429 or subscription gap are retried next time.

---

## v1.26.8 - 2026-04-08

### Bug Fixes
- **Grail batch: "Stream error: network error" fixed** — root cause was a 60s silent gap between sub-batches tripping nginx's default `proxy_read_timeout 60s`. The `_time.sleep(wait_secs)` calls are replaced with a `_sleep_with_keepalive()` inner generator that wakes every 10 seconds and re-emits the `waiting` SSE event with an updated countdown, keeping data flowing through any proxy.

### Features
- **Grail batch: live log panel** — a dark monospace log panel appears below the batch controls when a run starts. Each plan result and inter-batch wait is timestamped and appended (up to 100 lines, trimmed from oldest). Wait keep-alive ticks are not logged (only the first tick of each wait is logged). Panel persists until page reload. Server-side `logger.info()` calls added throughout `generate()` for gunicorn/file log visibility.

---

## v1.26.7 - 2026-04-07

### Bug Fixes
- **Grail batch: 429 rate limit now auto-retries instead of aborting** — when Massive returns a 429 mid-batch, the app now waits out the remainder of the 60s window (showing a live countdown) and automatically retries the same plan, then continues with the rest. The "press the button again" workaround is no longer needed.

---

## v1.26.6 - 2026-04-07

### Features
- **Grail batch analyze: SSE streaming with configurable count and live progress** — complete overhaul of the "Analyze All" batch button:
  - Configurable count input (default 4) next to the button; validates positive integers only
  - Real-time progress via Server-Sent Events: shows `done/total` and current plan outcome as each plan completes
  - Smart rate-limiting: processes 5 plans per 60-second window (Massive free tier); measures actual elapsed time per sub-batch and sleeps only the remaining seconds
  - Live countdown during inter-batch wait (e.g. "waiting 47s before next batch…")
  - Button grays out and disables while the batch is running; re-enables on completion or error
  - Aborts immediately on 429 rate-limit with a clear message; shows completion summary on finish
  - No page reload — results accumulate while you watch

---

## v1.26.5 - 2026-04-07

### Bug Fixes
- **Grail batch analyze: throttling and rate-limit safety** — the "Analyze All" button previously fired all 50 plans with no delay, immediately hitting Massive's free-tier limit (5 req/min) after the first 4–5 plans. Fixed:
  - Batch cap reduced to **4 plans per press** (safe for one HTTP response within ~40s at 13s/call)
  - 13-second sleep between API calls to stay within the 5 req/min limit
  - Early abort with a warning flash if a 429 is received mid-batch
  - `fetch_status = "rate_limited"` added for 429 responses (previously folded into `"failed"`)
  - Button label updated to "Analyze Next 4" with a rate-limit note
- **Grail analyzer: `fetch_status` now included in return dict** — allows callers (batch loop, future tooling) to inspect the fetch outcome without re-querying the DB

---

## v1.26.4 - 2026-04-07

### Bug Fixes
- **Grail plan analysis: no_subscription bypasses cached bar scan** — when fetch_status is `no_subscription`, the analyzer now skips loading bars from `ohlcv_price_series` entirely. Previously, incidentally cached bars for the symbol could cause the zone scan to run and produce a misleading `no_entry` outcome instead of `no_data`. Existing `no_entry` results on futures plans can be corrected by clicking Re-analyze.

---

## v1.26.3 - 2026-04-07

### Bug Fixes
- **Grail plan analysis: futures data routing** — futures plans now use the Massive.com dedicated futures endpoint (`api.massive.com/futures/v1/aggs/`) instead of the standard equity endpoint. The equity endpoint silently returns 0 bars for futures tickers (HTTP 200, no error) making it impossible to distinguish a subscription gap from a throttle; the dedicated endpoint returns `NOT_AUTHORIZED` in the response body when the plan doesn't include futures, which is now detected and surfaced as `fetch_status = "no_subscription"`.
- **Grail plan detail/list: no_subscription badge** — futures plans without a subscription show a blue "no subscription" badge and an informative alert ("Futures data requires Massive.com plan upgrade") instead of the generic grey "no data" badge. The misleading ⚠ low bar count warning is suppressed for no_subscription results.

### Notes
- Futures data (MES, ES, NQ, etc.) requires a Massive.com plan that includes the futures add-on. The current subscription covers equities only. Upgrade at massive.com/pricing to enable futures zone analysis.

---

## v1.26.2 - 2026-04-07

### Bug Fixes
- **Grail plan analysis: timezone fix for fetch window** — `file_created_at` in grail_files is stored as naive Eastern local time. The analyzer was treating it as UTC, shifting the fetch window 4 hours early (e.g. a plan at 11:30 AM ET would fetch 6:00–9:30 AM ET = pre-market, yielding ~43 bars instead of ~150). Now correctly converts naive ET → UTC before computing the T−90/T+120 window.
- **Grail plan analysis: Re-analyze always forces a re-run** — clicking Re-analyze on the plan detail page now unconditionally deletes the existing result and re-runs, regardless of the previous outcome (previously only `no_data` was retriable without manual DB intervention).
- **Grail plan detail: diagnostic fetch info** — the analysis card now shows:
  - Bars received vs. expected (expected = NYSE market-hours minutes in the fetch window)
  - A ⚠ "low" badge and alert when bars scanned < 60% of expected
  - The fetch window (UTC start → end) and the raw plan timestamp for comparison
  - `bars_expected` column added to `grail_plan_analyses` table

---

## v1.26.1 - 2026-04-07

### Bug Fixes
- **Grail plan analysis: `no_data` outcome** — when no 1-minute bars are available (e.g. API throttled), the outcome is now recorded as `no_data` (dark badge) instead of incorrectly showing `no entry`. A `no_data` result is treated as retriable: clicking Analyze again re-runs the analysis and overwrites the placeholder once bars are available.

---

## v1.26.0 - 2026-04-07

### New Features
- **Grail Plan Browser** (`/admin/grail-plans`) — browse, filter, and analyze grail plans directly from the `grail_files` database without needing a linked trade.
  - Filter by symbol, date range, and asset type (Stock / Options / Futures).
  - Paginated table shows entry zone, ideal entry price, direction, and analysis outcome for each plan.
  - Aggregate stats bar: total analyzed, entry reached %, success %, failure %, inconclusive %.
  - **Zone-based analysis** (`grail_plan_analyses` table): scans 1-min bars (T−90 to T+120) to determine whether price entered the entry zone and subsequently hit TP1 or the stop zone first.
    - Outcome: `success` (TP1 zone reached first), `failure` (stop zone reached first), `inconclusive` (entry touched, neither reached in window), `no_entry`.
    - Also tracks whether the ideal entry price (zone mid) was touched.
  - Per-plan "Analyze" button and "Analyze All (filtered, up to 50)" batch action.
  - Plan detail page (`/admin/grail-plans/<id>`) shows full zone parameters and analysis card.
- **Grail Plans** link added to the admin sub-nav (visible from all admin pages).

## v1.25.2 - 2026-04-07

### Internal
- **grail_files schema update** — Accounts for new pre-extracted columns added by `save-grail-json` (`entry_low`, `entry_high`, `stop_low`, `stop_high`, `tp1_low`, `tp1_high`, `tp2_low`, `tp2_high`, `entry_direction`). The HG evaluator now reads these columns directly for equity plans instead of navigating JSONB at query time. Option plans continue to use `stock_price_range` from JSON for stop/TP (underlying prices, not option premium). Direction filtering in `batch_grail_coverage` and `find_grail_match` also simplified to use the `entry_direction` column. `list_grail_candidates` now returns `entry_low`/`entry_high` for zone display without JSON parsing.

---

## v1.25.1 - 2026-04-01

### Bug Fixes
- **Grail plan "Skip" action** — when candidates exist but no plan is matched, a **Skip** button now appears alongside "Select Plan". Clicking it records the deliberate choice to use no plan (`grail_plan_rejected = true`). Previously, the Reject button only appeared when a plan was already matched.
- **Trades list indicator for skipped plans** — `grail_plan_rejected = true` now shows `!` in the trades list (decision made) instead of blank. Blank is now reserved strictly for trades where no grail plan candidates exist at all.

---

## v1.25.0 - 2026-04-01

### New Features
- **Grail plan indicator column on trades list** — A narrow column between ID and Symbol shows the grail plan status for each trade at a glance:
  - `!` (cyan) — a plan is matched (auto-matched by direction or manually selected)
  - `?` (yellow) — grail plans exist for that ticker/day but none is currently matched
  - blank — no grail plans available for that ticker/day, or match was explicitly rejected
  - Status is computed in a single batch query per page load (one round-trip to grail_files regardless of page size).

---

## v1.24.0 - 2026-04-01

### New Features
- **Grail plan direction filtering** — Auto-matching now filters by trade direction (`LONG`/`SHORT`) when querying the grail_files database. A SHORT plan will no longer be matched to a LONG trade and vice versa when multiple plans exist for the same ticker on the same day.
- **Manual grail plan override** — Trade detail page now shows grail plan controls:
  - **Change Plan / Select Plan** — expands an inline candidate list of all grail plans for that ticker on the trade date, each showing time, direction (LONG/SHORT badge), and asset type. Click **Select** to pin a specific plan.
  - **Reject** — explicitly marks the trade as having no matching plan; suppresses auto-matching.
  - **Reset** — clears any override and re-enables direction-filtered auto-matching.
  - A "manual" badge appears when a plan is pinned; "No plan (manually set)" badge when rejected.
  - HG analysis respects the manual override — the "Analyze HG Plan" button uses the pinned plan instead of re-running auto-match.

### Database Migration
- `trade_annotations`: added `grail_plan_id` (integer, nullable) and `grail_plan_rejected` (boolean, default false).
- Run `trading-journal db migrate` to apply.

---

## v1.23.0 - 2026-03-30

### New Features
- **OHLCV Explorer** — New "Explore OHLCV" sub-tab on Admin → Market Data. Provides a read-only data exploration interface for the `ohlcv_price_series` table:
  - **Summary stats** — total bar count, distinct symbol count, earliest/latest bar date, row counts by timeframe.
  - **HG Plan Coverage table** — one row per `hg_market_data_requests` entry (newest first), showing symbol, grail plan ID, timeframe, fetch window, bars stored, status badge, and whether an `HgAnalysisResult` exists.
  - **Schema Reference** — collapsible reference card showing all columns and types for both `ohlcv_price_series` and key columns of `hg_market_data_requests`.
  - **SQL Query box** — free-form SELECT query textarea (SELECT-only enforced server-side; multi-statement blocked) with results table capped at 500 rows.
  - Pre-filled starter query JOINs bars back to their source HG plan.

---

## v1.22.0 - 2026-03-29

### New Features
- **HG plan analysis UI (Phase 4)** — Full linked-trade comparison view and batch backfill.
  - **Trade detail page** — When a grail plan is linked to a trade, an "HG Plan Analysis" card appears at the bottom. It shows: entry zone touch type (badge: `top of zone` / `in zone` / `bottom of zone` / `through zone` / `never touched`), TP1/TP2 reached with bar counts, MFE/MAE, and a trade-vs-plan comparison (actual fill vs zone, actual exit vs TP1). A single "Analyze HG Plan" button (or "Re-analyze") triggers bar hydration + evaluation and redirects back with results shown immediately.
  - **Admin → HG Analysis** — New admin page (`/admin/market-data/hg-analysis`) lists all past HG analyses with fetch status, entry touch, TP1/TP2 outcome, MFE/MAE, and a link to the associated trade. A "Run Batch (up to 20)" button iterates all trades, finds grail matches, and runs hydration + evaluation for any not yet analyzed. "HG Analysis" tab added to all admin nav pills.

---

## v1.21.0 - 2026-03-29

### New Features
- **HG plan evaluator (Phase 3)** — `trading_journal/hg_evaluator.py` adds `evaluate_hg_plan(request_id)`. Reads 1-minute bars from `ohlcv_price_series` for an already-hydrated request, runs a deterministic bar-scan, and writes a versioned row to `hg_analysis_results`. Evaluated fields include: entry zone touch (with type classification: `never` / `top_of_zone` / `in_zone` / `bottom_of_zone` / `through_zone`), TP1/TP2 reached (checked only on bars after the entry bar), MFE/MAE with timestamps, `bars_to_entry`, `bars_from_entry_to_tp1/tp2`, and linked-trade comparison prices. Plan parameters (zone, targets, stop) are snapshotted at eval time so results remain stable if grail plan data changes. All prices use `stock_price_range` when present (option plans store option premium in `price_range` but underlying prices in `stock_price_range`). Idempotent: an existing result for the same `(request_id, analysis_version)` is returned as-is.

---

## v1.20.0 - 2026-03-29

### New Features
- **HG bar hydration (Phase 2)** — `trading_journal/hg_hydration.py` adds `hydrate_hg_plan(user_id, grail_plan_id, completed_trade_id=None, timeframe='1m')`. Looks up the grail plan from `grail_files`, computes the fetch window (plan_time − 30m through plan_time + 90m, extended to linked trade exit when applicable), fetches the full bar range from Massive/Polygon in a single API call, upserts bars into the shared `ohlcv_price_series` cache, and records the request lifecycle in `hg_market_data_requests` (pending → success/partial/failed). Idempotent: a successful request for the same window is returned as-is; failed/partial requests are retried. `MassiveClient` gains a new `fetch_window_bars(symbol, from_ts, to_ts, timeframe)` method that fetches a wide time window (vs the existing narrow ±3-minute fetch).

---

## v1.19.0 - 2026-03-29

### New Features
- **HG historical analysis schema (Phase 1)** — Two new tables added via Alembic migration:
  - `hg_market_data_requests` — audit trail of bar-fetch requests for a given HG plan (symbol, timeframe, window, status, bar counts, provider metadata).
  - `hg_analysis_results` — versioned, deterministic evaluation results per HG: entry-zone touch type (`never`/`top_of_zone`/`in_zone`/`bottom_of_zone`/`through_zone`), TP1/TP2 reached, MFE/MAE with timestamps, bars-to-entry, and linked-trade comparison hooks. Results are stored, not live-computed, and keyed by `analysis_version` so logic can evolve without losing historical rows.
  - Raw bars continue to live in the shared `ohlcv_price_series` cache (unchanged).

---

## v1.18.2 - 2026-03-28

### Improvements
- **ohlcv_price_series** — Added `vwap` column (`NUMERIC(18,8)`) to the market data table.

---

## v1.18.1 - 2026-03-27

### Improvements
- **Nav "Tools" dropdown** — Upload CSV, Settings, and Admin are now grouped under a single "Tools" dropdown in the navbar, reducing top-level clutter. Admin only appears for admin users, separated by a divider.

---

## v1.18.0 - 2026-03-27

### New Features
- **NinjaTrader futures ingestion** — Upload NinjaTrader executions CSV files (`-exec.csv`) via the existing `/upload` page. The file format is auto-detected; Schwab and NinjaTrader files can be mixed in a single upload. Parses `MES JUN26`-style instrument names into a root symbol (`MES`) plus contract expiry date; supports futures contracts from multiple brokers (MES, ES, NQ, MNQ, YM, CL, GC, and more). Per-contract P&L multipliers are applied correctly (e.g. MES = $5/point). Entry/exit prices are stored as index points so the trades list shows recognisable levels (e.g. 6590.50) rather than contract notional. Contract months are kept separate for position grouping (JUN26 and SEP26 are independent positions). New Alembic migration expands the `instrument_type` constraint to include `FUTURES`.
- **Bulk delete trades** — The trades list now has a "Select to Delete" button. Clicking enters selection mode: row-level checkboxes appear, a "Select All" toggle appears in the header, and selected rows highlight. A "Delete Selected (N)" button is enabled once at least one trade is checked. Pressing it shows a confirmation dialog then permanently deletes the selected completed trades, their underlying executions, and their annotations, and reprocesses positions for affected symbols. Single-trade delete (on the trade detail page) is now available to all logged-in users rather than admins only.

---

## v1.17.0 - 2026-03-19

### New Features
- **Journal** — Timestamped free-form notes, independent of any trade. Accessible via the new "Journal" nav item (between Settings and About). Supports markdown via the EasyMDE editor (same as trade notes). Each note has an optional title; the list shows newest first with a body snippet and timestamp. Notes can be created, edited, and deleted.
- **Journal notes included in export** — Admin → Export now includes all journal notes per user in the downloaded JSON (format v3.0). Notes are exported at the user level alongside trade annotations. `export_metadata.schema` documents the natural keys for re-import: `["username", "symbol", "opened_at"]` for annotations and `["username", "created_at"]` for notes.

---

## v1.16.13 - 2026-03-18

### Bug Fixes
- "Resolve Option Trades" enrichment no longer silently swallows failures. The route is now synchronous — it runs the API calls inline and immediately flashes a specific success/warning/danger message covering all outcomes: enriched, failed (no price data), unavailable (too old for API plan), API key not set, and unexpected exceptions. Previously the result was stored in an in-memory dict by a background thread and only shown if the user happened to refresh at the right moment; after a container restart or a timing race the result was simply lost.

---

## v1.16.12 - 2026-03-18

### Bug Fixes
- Market Data enrichment result banner and fetch error banner showed literal `&#9888;` / `&#9989;` / `&#10060;` text instead of emoji icons — Jinja2 auto-escapes string literals so HTML entities in `{{ }}` expressions are never interpreted. Replaced with direct Unicode characters (⚠️ ✅ ❌).

---

## v1.16.11 - 2026-03-18

### Bug Fixes
- Trade annotations (setup pattern, notes, stop price, etc.) were appearing blank after a CSV re-import because `reprocess_all_completed_trades` deleted and rebuilt `completed_trades` rows, leaving annotation FKs NULL. Annotations were only re-linked lazily when a user opened a trade detail page, so the trades list showed them as empty. Fixed by eagerly re-linking all orphaned annotations to their new `completed_trade_id` (matched on the natural key `user_id / symbol / opened_at`) immediately after the rebuild.

---

## v1.16.10 - 2026-03-16

### Improvements
- Admin → Market Data "Fetch Bars" tab now has a 1m / 5m / 15m timeframe selector; selected timeframe is shown as a badge on the result card.
- Background enrichment result is now persisted in memory and surfaced as a success/warning/error banner on the next page load, replacing the previous "refresh in ~30s" flow.
- Removed debug prints from the enrichment thread; errors are now captured and displayed in the result banner rather than silently logged.

---

## v1.16.8 - 2026-03-16

### Debug
- Log Polygon 403 response body to identify plan/rate-limit errors.

---

## v1.16.7 - 2026-03-16

### Debug
- Added trace prints to enrichment thread and `enrich_trades_by_ids` to diagnose silent failures.

---

## v1.16.6 - 2026-03-16

### Bug Fixes
- Market Data "Resolve Option Trades" panel: "Opened At" times now display correctly in ET instead of being shifted 4–5 hours early (timestamps were stored as naive ET but incorrectly treated as UTC during display).
- Polygon API enrichment now fetches bars at the correct UTC time — fixes the root cause of `unavailable` results when the trades were actually within the free-tier coverage window.
- Added daily-bar fallback when 1-minute bars return 403 or empty results, improving coverage for older trades on the free tier.

---

## v1.16.5 - 2026-03-16

### Bug Fixes
- Trade detail page: Save button is now disabled on load and re-disabled after a successful save; it enables only when a field has been changed.

---

## v1.16.4 - 2026-03-15

### Improvements
- Both enrichment paths (upload auto-enrich and admin manual enrich) are now fully non-blocking — the page responds immediately and enrichment runs in a background thread.

---

## v1.16.3 - 2026-03-15

### Bug Fixes
- Replaced raw `HTTP Error 403: Forbidden` with a specific, actionable message when the Polygon.io API key is invalid or rate-limited.

---

## v1.16.2 - 2026-03-15

### Improvements
- Admin → Market Data page reorganized into two clearly named tabs: **Enrich Underlying Prices** and **Fetch 15-min Bars**.

---

## v1.16.1 - 2026-03-15

### Improvements
- Removed artificial sleep from `enrich_trades_by_ids` — 4 sequential Polygon calls complete in ~5–15 s under the free-tier rate limit without it.
- Gunicorn timeout raised to 120 s to cover worst-case enrichment latency (requires container rebuild).

---

## v1.16.0 - 2026-03-15

### New Features
- Admin → Market Data now shows a card listing all option trades missing `underlying_at_entry`, with a one-click button to enrich them via Polygon.io.

---

## v1.15.0 - 2026-03-15

### Bug Fixes
- Stop price input now enforces `min="0.0001"` so the browser rejects negative values.
- Grail stop is only used as a placeholder when it is a valid positive number, eliminating the spurious `-0.01` that was coming from malformed grail plan JSON.

---

## v1.14.4 - 2026-03-15

### Bug Fixes
- Fixed annotation route to handle a null trade entry price without raising a server error.
- Corrected template rendering for trade entry display.

---

## v1.14.3 - 2026-03-15

### Bug Fixes
- Fixed broken annotation route after earlier template refactor (required container restart).

---

## v1.14.1 - 2026-03-15

### Bug Fixes
- `underlying_at_entry` field now accepts null/blank values without validation error on the annotation form.

---

## v1.14.0 - 2026-03-15

### New Features
- **Market data enrichment (Polygon.io / MASSIVE)** — New `MassiveClient` reads `MASSIVE_API_KEY` from the environment; if absent, enrichment is silently disabled and the upload flow is unaffected.
- `get_underlying_close_at(symbol, ts)` — fetches the 1-min OHLCV bar closest to a fill timestamp, with an in-process cache to avoid redundant API calls.
- `enrich_missing_underlying_prices(user_id)` — idempotent bulk enricher that fills `underlying_at_entry` for all option trades that are missing it; writes into `trade_annotations`, creating the row if needed.

---

## v1.13.1 - 2026-03-14

### Bug Fixes
- Fixed table formatting in the trade notes section.

---

## v1.13.0 - 2026-03-14

### New Features
- **Trade context annotations** — Three new fields on the annotation form: ATM Engaged (not used / entry only / full session), Exit Reason (Hit T1/T2/T3, stopped out, time stop, early exit, held too long), and Underlying Price at Entry (options only — records the spot price of the underlying at fill time for future plan adherence analysis).
- These fields are included in the admin annotation export (format v2.0).

### Improvements
- Notes field on trade detail page now fills the viewport height and scrolls internally, with the Save button always visible below it.

---

## v1.12.3 - 2026-03-13

### Improvements
- Dashboard defaults to "All time" view on load.
- Dashboard account filter dropdown added.
- Account filter now preserved across sort column clicks and pagination links on the trades list.
- Fixed show/hide toggle for dashboard equity curve (replaced `display:none!important` with plain toggle).
- Fixed today's date calculation to use local timezone instead of UTC.

---

## v1.8.0 - 2026-03-12

### New Features
- **Release Notes page** — "About" nav item shows full release history with collapsible accordion; current version expanded by default; markdown rendered to HTML.
- **Admin export** — Export page fetches all active users and merges annotation counts; export download supports multi-user selection with per-user trade grouping and `format_version: "2.0"` payload.

### Improvements
- Admin export now uses `UserManager.list_users()` for consistent user enumeration.

---

## v1.6.0 - 2026-02-28

### New Features
- **Settings page** — Per-user preferences (timezone, display options) stored in the database.
- **API key management** — Users can regenerate their own API key from the Settings page.

### Improvements
- Paginated trades list now persists `per_page` selection across sessions.
- Dashboard date-range filter is preserved in the URL for bookmarking.

---

## v1.5.0 - 2026-02-14

### New Features
- **Admin user management** — Admins can create, deactivate, reactivate, promote, and delete users from `/admin/users`.
- **Batch CSV upload** — Ingest page accepts multiple files in one request.

### Bug Fixes
- Fixed duplicate detection when re-ingesting files with overlapping date ranges.

---

## v1.4.0 - 2026-01-31

### New Features
- **Dashboard analytics** — Comprehensive metrics: win rate, average P&L, largest win/loss, equity curve.
- **Pattern performance report** — Breakdown of P&L and win rate by setup pattern.

### Improvements
- Position tracker now handles partial closes correctly for average cost basis.

---

## v1.3.0 - 2026-01-15

### New Features
- **Trade detail page** — View executions, annotate setup pattern, and add/edit notes for any completed trade.
- **Pattern management** — Managed dropdown for setup patterns via `/admin/patterns`.

---

## v1.2.0 - 2025-12-31

### New Features
- **Multi-user support** — All tables scoped by `user_id`; session-based login with username/password.
- **API key authentication** — SHA-256 hashed keys for programmatic access.
- **Admin mode** — `ADMIN_MODE_ENABLED` env var grants admin access for development/testing.

---

## v1.1.0 - 2025-12-15

### New Features
- **Positions report** — Running totals and average cost basis per symbol.
- **Completed trades report** — Paginated list of round-trip trades with P&L.
- **CLI reporting commands** — `report trades`, `report positions`, `report dashboard`.

---

## v1.0.0 - 2025-12-01

### Initial Release
- NDJSON ingestion from Schwab CSV converter output.
- Three-tier data hierarchy: executions → completed trades → positions.
- Average cost (weighted average) P&L methodology.
- Alembic migrations, SQLAlchemy 2.0, PostgreSQL 14+.
- Click CLI with `ingest`, `db`, `report`, `pattern`, and `notes` command groups.
