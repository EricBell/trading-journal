# Trading Journal — System Overview

**Version:** 1.41.0
**Last Updated:** 2026-12-16
**Status:** Production (Phase 4 complete)

This document is the authoritative single-page description of what the system does, how it
is built, why key decisions were made, and what remains open. It is intended to be shared
with other engineers and LLMs to elicit analysis and feedback. Keep it current as the system
evolves.

---

## 1. Problem Statement

Day traders using Charles Schwab generate CSV activity reports after each session. These
files contain raw fills — individual order executions — that must be stored, correlated, and
analyzed to understand trading performance over time.

The existing **schwab-csv-to-json** sibling project converts raw Schwab CSVs into normalized
NDJSON. This application picks up from there: it ingests that NDJSON (and directly accepts
CSV uploads via web UI), stores everything in PostgreSQL, correlates buy and sell executions
into round-trip trades, calculates P&L using average cost basis, and surfaces the results
through both a web dashboard and a CLI.

The hard problems this application solves:

- **Idempotent re-ingestion.** Traders frequently re-upload the same file after corrections.
  The system must produce identical results whether a file has been uploaded once or ten times.
- **Correct P&L after partial fills.** A single "trade" may involve 4–6 individual execution
  rows at slightly different prices. Average cost basis must be maintained correctly across
  partial opens and closes.
- **Option expiry.** Open option positions that pass their expiration date must be closed
  automatically (long = full loss of premium, short = full retention of premium), and that
  closure must also produce a Tier 1 execution record so `TradeCompletionEngine` can pair it
  against the opening leg(s) — otherwise a spread with an expired leg never produces a
  `CompletedTrade` at all, even though the position correctly shows flat (§5.12, issue #47).
- **Performance at upload time.** With a remote PostgreSQL server and a gunicorn worker timeout
  of 30 seconds, rebuilding all positions after every upload was fatal. Position reprocessing
  is now scoped to only the symbols present in the uploaded file.

---

## 2. Architecture

```
 Schwab CSV file
      │
      ▼
 CsvParser                    ← reads raw Schwab CSV; parses account line (row 1);
      │                          detects sections; normalises columns; emits record dicts
      │
      ▼
 NdjsonRecord (Pydantic)      ← validates each record; extracts option fields;
      │                          generates unique_key for dedup
      │
      ▼
 NdjsonIngester               ← bulk UPSERT into trades table;
      │                          resolves/creates Account records;
      │                          calls TradeCompletionEngine;
      │                          calls PositionTracker (symbol-scoped)
      │
      ├──► trades              (executions / fills)
      │
      ├──► TradeCompletionEngine  ──► completed_trades   (round-trip trades)
      │
      └──► PositionTracker        ──► positions           (running aggregate)

 Web UI (Flask)
      ├── /ingest              upload CSV or NDJSON
      ├── /                    dashboard (metrics, equity curve)
      ├── /trades              paginated completed trades list
      ├── /trades/<id>         trade detail + grail plan link
      ├── /positions           open and closed positions
      ├── /positions/<id>      position detail: fill-by-fill history for partial closes
      ├── /admin/users                  user management (admin only)
      ├── /admin/market-data            Polygon.io enrichment + OHLCV explorer (admin only)
      ├── /admin/market-data/hg-analysis  HG plan analysis dashboard + batch trigger (admin only)
      ├── /admin/grail-plans            Grail Plan Browser: filter, analyze, batch-analyze (admin only)
      ├── /admin/export                 annotation export as JSON (admin only)
      ├── /journal             timestamped free-form notes (list + create + edit + delete)
      ├── /notepad             pre-/post-trade notepad (list + create + edit + delete + match to trade)
      ├── /about               release notes accordion
      └── /api/*               JSON API (dashboard, trades)

 CLI (Click via main.py)
      ├── ingest file / batch
      ├── db migrate / status / reset / process-trades
      ├── report trades / positions / dashboard
      ├── pattern annotate / list / performance
      ├── notes add / show / edit
      └── users list / create / deactivate / …
```

---

## 3. Three-Tier Data Hierarchy

This is the central design of the system. Understanding it is required to reason about
any part of the codebase.

```
TIER 1 — trades (executions)
  One row per broker fill. Immutable input data. Never recalculated.
  Source: NDJSON / CSV upload.
  Key fields: unique_key, exec_timestamp, symbol, side, qty, net_price,
              pos_effect ("TO OPEN" / "TO CLOSE"), instrument_type (EQUITY/OPTION/FUTURES), option_data (JSONB)
  FK: completed_trade_id (nullable until TradeCompletionEngine runs)

TIER 2 — completed_trades (round-trip trades)
  One row per buy→sell (or sell→buy) round trip. Derived from Tier 1.
  Can be fully deleted and rebuilt from the trades table at any time.
  Key fields: entry_avg_price, exit_avg_price, net_pnl, opened_at, closed_at,
              hold_duration, is_winning_trade, trade_type

TIER 3 — positions (running aggregate)
  One row per (user, symbol, instrument_type, option_details). Derived from Tier 1.
  Can be fully deleted and rebuilt at any time.
  Key fields: current_qty, avg_cost_basis, total_cost, realized_pnl,
              opened_at, closed_at
```

**Critical implication:** Tier 2 and Tier 3 are **fully derived**. The only durable
user data is in Tier 1 (`trades`) and in `trade_annotations` (see §5). If `completed_trades`
or `positions` are ever corrupted, running `db process-trades` and position reprocessing
restores them exactly.

---

## 4. Database Schema

### Core tables

| Table | Purpose | Key constraints |
|---|---|---|
| `users` | Auth, multi-user isolation | username UNIQUE, api_key_hash UNIQUE |
| `accounts` | Brokerage accounts per user | (user_id, account_number) UNIQUE |
| `trades` | Individual fills (Tier 1) | (user_id, unique_key) UNIQUE; `spread_order_tag` groups legs of a multi-leg order |
| `completed_trades` | Round-trip trades (Tier 2) | user_id FK; `spread_group_id` links to source spread order tags |
| `trade_annotations` | Manual annotations (pattern, notes, stop, atm_option_id, exit_reason, underlying_at_entry) | (user_id, symbol, opened_at) UNIQUE |
| `positions` | Running position aggregate (Tier 3) | (user_id, symbol, instrument_type, option_details, account_id) UNIQUE |
| `setup_patterns` | User-managed dropdown: pattern names | case-insensitive UNIQUE per user |
| `setup_sources` | User-managed dropdown: signal sources | case-insensitive UNIQUE per user |
| `atm_options` | User-managed dropdown: ATM Engaged options (replaces legacy free-text `atm_engaged` string) | case-insensitive UNIQUE per user |
| `processing_log` | Ingest audit trail | (user_id, file_path, processing_started_at) UNIQUE |
| `ohlcv_price_series` | 1-min and daily OHLCV bars fetched from Polygon.io; cached to avoid redundant API calls; includes `vwap` column | (symbol, timestamp, timeframe) UNIQUE |
| `hg_market_data_requests` | Audit trail of bar-fetch operations tied to a grail plan: symbol, timeframe, fetch window, status, bar counts, window rule | (user_id, grail_plan_id, timeframe, fetch_start_at, fetch_end_at) UNIQUE |
| `hg_analysis_results` | Versioned evaluation results per HG plan: entry touch type, TP1/TP2 reached, MFE/MAE, bars-to-entry, linked-trade comparison | (hg_market_data_request_id, analysis_version) UNIQUE |
| `grail_plan_analyses` | Plan-centric zone-based analysis results from Grail Plan Browser: entry/stop/TP1 zone touch, outcome, fetch metadata, bars_expected | (grail_plan_id, analysis_version) effectively UNIQUE per user; user_id FK |
| `journal_notes` | Free-form trader notes (not trade-linked): title, body (markdown), timestamps | note_id PK; user_id FK |
| `notepad_entries` | Pre-/post-trade notepad captures: optional symbol/account, markdown body, match state (`matched_trade_id`, `matched_symbol`, `matched_opened_at`, `matched_at`) | notepad_id PK; user_id FK; `matched_trade_id` FK to `completed_trades` ON DELETE SET NULL |
| `backtest_strategy_types` | User-managed dropdown: spread strategy names for backtest runs | case-insensitive UNIQUE per user; is_active soft-delete |
| `backtest_underlyings` | User-managed dropdown: underlying instruments for backtest runs | case-insensitive UNIQUE per user; is_active soft-delete |
| `backtest_runs` | One row per backtest experiment: parameter set (strategy, underlying, entry time, entry style, width, DTE, strike selection, profit target, stop rule, date range, tool) + aggregate results (trade count, win rate, avg/total P&L, avg win/loss, profit factor, max win/loss/drawdown) + status (draft/complete) | run_id PK; user_id FK; entry_style CHECK (simultaneous\|staged) |
| `backtest_leg_rules` | Structured per-leg early-exit rules within a backtest run (e.g. "close long legs when premium ≤ $0.05") | run_id FK ON DELETE CASCADE; (leg_target, trigger_condition, action, sort_order) |

### Why `trade_annotations` is a separate table

Annotations (pattern, notes, stop price) are the only data the user enters manually.
The `completed_trades` table is destroyed and rebuilt during `db process-trades`. If
annotations lived on `completed_trades`, every reprocess would delete them.

`trade_annotations` has an FK to `completed_trades` but with `ON DELETE SET NULL`. It
also carries a natural key `(user_id, symbol, opened_at)` so it can be re-linked to a
newly rebuilt `completed_trades` row without losing any annotation data.

### Option representation

Options use a JSONB column (`option_data`) on `trades` and `completed_trades` storing:
`{symbol, exp_date, strike, right, underlying}`. The options multiplier (100x) is applied
at P&L calculation time via `get_contract_multiplier()` in `positions.py`. Options are
identified for uniqueness by `(symbol, instrument_type, exp_date, strike_price, option_type)`.

---

## 5. Key Design Decisions

### 5.1 Average cost basis (not FIFO or LIFO)

All P&L uses weighted average cost. When shares are added to an existing position, a new
average is computed: `(old_total_cost + new_cost) / new_total_qty`. When shares are closed,
P&L = `(exit_price − avg_cost) × qty`.

Chosen for: computational simplicity, platform compatibility, correct behavior on partial
fills. FIFO would require lot tracking which adds significant complexity without meaningful
accuracy gain for the target use case (intraday equities/options).

### 5.2 Idempotent UPSERT ingestion

`NdjsonIngester._insert_records_with_tracking` uses PostgreSQL `INSERT … ON CONFLICT DO UPDATE`
keyed on `(user_id, unique_key)`. Re-uploading the same file updates the existing rows
(timestamps, prices) rather than creating duplicates. Position reprocessing after ingest
rebuilds from scratch, so the final state is always correct regardless of upload history.

`unique_key` is generated in `NdjsonRecord` as a colon-joined string of
`(exec_time or time_canceled, symbol, side, qty, net_price)`, with sentinel placeholders
(`no_symbol`, `no_side`, etc.) for missing fields. It is purely content-based — no source
filename or row index — so the same fill imported from two overlapping CSV exports always
produces the same key and the second import updates rather than duplicates the row
(issue #19).

The `ON CONFLICT DO UPDATE` set clause (both `_insert_records` and
`_insert_records_with_tracking`) also refreshes `spread_order_tag` and `spread_type` on
every re-ingest, not just price/timestamp fields. Without this, a trade misclassified by an
older/buggy parser version would keep its bad classification forever even after the parser
was fixed and the file re-uploaded, since only price/timestamp columns were being updated
on conflict (issue #23).

Because `unique_key` has no row/sequence component, two genuinely distinct fills that share
identical `(exec_time, symbol, side, qty, net_price)` — e.g. a multi-lot order that fills as
several same-second, same-price partial executions — would otherwise collide and the second
fill's UPSERT would silently overwrite the first instead of inserting a new row (issue #25).
`_insert_records_with_tracking` guards against this via `_disambiguate_unique_key`: the first
occurrence of a given key keeps it unchanged, and later occurrences get a `:1`, `:2`, ...
suffix. Occurrence order is stable across re-uploads of the same file, so idempotent
re-ingestion (issue #19) still holds.

Occurrence counting is scoped **per source file** (`NdjsonRecord.source_file`, populated by
`CsvParser`/`NinjaTraderParser`), not per whole batch, but the occurrence *index* is shared
across files: the first file to report occurrence N of some content-key claims the final
`:N` suffix for that index, and any other file's own occurrence N of the same content-key
reuses it instead of minting a new one. This closes a gap where uploading two overlapping
export files together in one batch — e.g. Schwab's `TradeActivity.csv` and
`TradeActivity-ind.csv` both containing the same real execution — would otherwise recreate
duplicate rows even though single-file idempotency (issue #19) and same-file multi-lot
preservation (issue #25) both held individually (issue #31). A batch with 2 files × 2
identical fills each still collapses to exactly 2 rows (the genuine multi-lot pair), not 4.
Records without a `source_file` (legacy NDJSON) are grouped under a single `None` bucket,
degrading to the old whole-batch-scoped behavior. `ingest_records`'s return dict (and the
web upload flash message / `ingest csv` CLI output) surface a `cross_file_duplicates_skipped`
count when this collapsing occurs.

### 5.3 Symbol-scoped position reprocessing

**Before (broken):** every upload called `reprocess_all_positions(user_id)`, which deleted
and rebuilt every position the user has ever had. With a remote PostgreSQL server this
exceeded the gunicorn 30-second worker timeout.

**After (current):** ingestion extracts the set of symbols in the uploaded file and calls
`reprocess_positions_for_symbols(user_id, symbols)`, which touches only those symbols.
The full rebuild (`reprocess_all_positions`) is still available for CLI/admin use.

Both paths share `_rebuild_positions_in_session`, which keeps an in-memory dict of positions
and issues a single bulk UPSERT at the end — no per-trade commits, no per-trade DB reads.

### 5.4 TradeCompletionEngine grouping algorithm

Executions are split into two paths before grouping:

**Spread path** — any execution with a non-null `spread_order_tag` is routed to
`_process_spread_trades()` (see §5.8). These are never mixed with the standard path.

**Standard path** — executions without a `spread_order_tag` are grouped by
`(account_id, symbol, instrument_type)` for equities, by
`(account_id, symbol, instrument_type, exp_date, strike_price, option_type)` for options,
or by `(account_id, symbol, instrument_type, contract_expiry)` for futures.
`account_id` is the outermost key, ensuring fills from different brokerage accounts for
the same symbol are never merged into a single `CompletedTrade`.

Within each standard group, fills are processed chronologically. A running `open_qty`
tracks the net position. When `open_qty` returns to zero, the group is sealed as a
`CompletedTrade`.

Fills with no account (NDJSON uploads without account info) have `account_id=None` and
group together correctly — Python treats `None` as a valid, comparable dict key.

### 5.8 Spread completion algorithm

Multi-leg options orders (e.g. vertical put debit spreads) are identified by a shared
`spread_order_tag` on every execution leg. `CsvParser` assigns the tag at parse time:
the parent row (which carries `exec_time` and `spread` type) gets a tag equal to
`{source_filename}:{row_index}`; continuation rows (same order, different leg) inherit
the parent's `exec_time`, `spread_type`, and tag.

The broker's `Spread` column is populated on *every* order, not just real combos — Schwab/ToS
puts the sentinel values `SINGLE` (single-leg options) and `STOCK` (equities) there for
plain, non-combo orders. `CsvParser` excludes these sentinels (`_NON_SPREAD_VALUES`) from
spread detection, so single-leg fills flow through the standard per-cycle averaging path
(§5.4) instead of being misrouted here. Before this fix (issue #20), a single-leg order
opened and/or closed across more than one fill could be split into wrong, incorrectly-priced
completed trades, or fully orphaned with no P&L at all.

`_process_spread_trades(session, spread_trades)` in `TradeCompletionEngine`:

1. Groups executions by `spread_order_tag` — all legs of one multi-leg order share a tag.
2. Classifies each tag group as **open** (all `TO OPEN`) or a pool of **close legs** (all
   `TO CLOSE`, pooled together across every close-side tag rather than kept as separate
   groups — see point 3). Mixed-effect groups are logged as warnings and skipped.
3. For each open group (processed oldest-first), candidate close legs are drawn from the
   pooled close legs sharing `(symbol, instrument_type, account_id, exp_date)` with an
   `exec_timestamp` at or after the open group's, and matched to the open group **leg-by-leg**
   by `(strike_price, option_type)` rather than requiring one close tag's full strike set to
   equal the open group's. This lets a spread's legs close across more than one order — some
   bought/sold back manually, others closed by a different order, others expired worthless
   (each expiration is synthesized as its own single-leg close, §5.12) — and still be
   recognized as one spread. A spread is only sealed once **every** leg's matched close
   quantity exactly equals its opened quantity; a leg left partially or entirely unmatched
   is logged as a warning and skipped rather than completed, so a genuine partial close never
   fabricates an inflated exit price/P&L (issue #23). Consumed close legs are tracked across
   open groups so the same close execution is never applied to two different spreads.
4. For each fully-matched open group, `_create_spread_completed_trade()` computes:
   - **Net debit** (open cost): `Σ net_price × qty × sign(BUY=+1, SELL=-1)` across open legs
   - **Net credit** (close proceeds): `Σ net_price × qty × sign(SELL=+1, BUY=-1)` across close legs
   - **net_pnl** = `gross_proceeds − gross_cost` (both multiplied by options multiplier 100×)
   - **option_details** JSONB: `{spread_type, exp_date, legs:[{strike, right, side}, …]}`
     (legs sorted highest-strike first)
5. One `CompletedTrade` row is created per fully-closed open group (not one per leg or per
   close order). All open legs plus every close leg consumed to close them are linked to
   that single `CompletedTrade` via `completed_trade_id`.

The `spread_group_id` column on `completed_trades` stores the sorted, comma-joined
`spread_order_tag` values from the cycle executions, providing a traceable link back to
the CSV row numbers that produced the trade.

Web UI: the trades list shows `$high/$low` strike notation for spread trades; the trade
detail page renders "Long Leg / Short Leg" rows instead of a single Strike/Type pair.

**Recovery note:** trades ingested before the issue #20 parser fix may still carry a stale
`spread_order_tag`/`spread_type` in the database, since re-ingestion didn't refresh those
columns until issue #23 was fixed (see §5.2). Existing bad data needs a one-time cleanup
(clear the stale tag, then rerun trade-completion reprocessing for the affected symbol) —
new/future ingests self-heal automatically now.

### 5.5 Grail integration (read-only external DB)

The `grail_files` database (separate PostgreSQL database on the same server) stores
pre-trade JSON plans created by the `save-grail-json` sibling project before a trade is
taken. On the trade detail page, `grail_connector.find_grail_match()` queries
`grail_files` for a record with the same ticker, on the same date, created before
`opened_at`. If found, a "View Trade Plan" button appears. The connection is
fire-and-forget: if `grail_files` is unreachable the page renders normally with no button.

As of April 2026 `grail_files` carries pre-extracted columns for the key plan levels
(`entry_direction`, `entry_low`, `entry_high`, `stop_low`, `stop_high`, `tp1_low`,
`tp1_high`, `tp2_low`, `tp2_high`). `grail_connector` uses these directly: direction
filtering in `find_grail_match` and `batch_grail_coverage` uses the `entry_direction`
column instead of navigating JSONB; `list_grail_candidates` returns `entry_low`/`entry_high`
so callers have the entry zone without parsing `json_content`.

### 5.6 HG plan analysis pipeline

"HG" (Historical Grail) is the system for evaluating pre-trade plans against actual
1-minute bar data after the fact. The pipeline has three stages:

**Stage 1 — Hydration** (`hg_hydration.py: hydrate_hg_plan`): Looks up the grail plan in
`grail_files`, computes a fetch window (plan creation time − 30m through + 90m, extended
to linked trade exit when applicable), fetches the full bar range from Polygon.io via
`MassiveClient.fetch_window_bars`, upserts bars into the shared `ohlcv_price_series` cache,
and writes an `HgMarketDataRequest` row (pending → success/partial/failed). Idempotent:
an existing successful request for the same window is returned as-is.

**Stage 2 — Evaluation** (`hg_evaluator.py: evaluate_hg_plan`): Reads the hydrated bars,
snapshots plan parameters (side, entry zone, targets, stop) from `grail_files`, runs a
deterministic bar-scan, and writes a versioned `HgAnalysisResult`. Evaluated fields:
entry-zone touch type (`never`/`top_of_zone`/`in_zone`/`bottom_of_zone`/`through_zone`),
TP1/TP2 reached with bar counts, MFE/MAE, and linked-trade comparison (actual entry/exit
vs plan zone). Results are keyed by `analysis_version` so logic can evolve without
destroying historical rows.

Parameter extraction (`_load_plan_params`) uses the pre-extracted columns where possible:
`entry_low`/`entry_high` (always underlying prices regardless of asset type) for the entry
zone; for **equity** plans, `stop_low`/`stop_high` and `tp1_low`/`tp1_high`/`tp2_low`/
`tp2_high` with direction-aware bound selection (long stop → `stop_high` / tighter upper
bound; long tp1 → `tp1_low` / conservative lower bound; mirrored for short). For
**option** plans, stop and TP still read from JSON `stock_price_range` because the
pre-extracted columns hold option premium prices, not the underlying prices the bar scan
requires. Falls back to JSON for any NULL column (pre-migration rows).

**Futures data**: Standard Polygon.io equity endpoint returns HTTP 200 with 0 bars for
futures tickers — indistinguishable from throttling. `MassiveClient.fetch_futures_window_bars`
calls the dedicated Massive futures endpoint (`api.massive.com/futures/v1/aggs/`), which
returns `{"status": "NOT_AUTHORIZED"}` in the JSON body (HTTP 200) when the subscription
does not cover futures. This is detected and surfaced as `fetch_status="no_subscription"`,
which short-circuits the bar scan (skipping `_load_bars`) and sets `outcome="no_data"`. The
Grail Plan Browser shows a blue "no subscription" badge. The plan is excluded from the
"already analyzed" filter on subsequent batch runs (the `no_data` outcome is not treated as
final) so it will be retried automatically if the subscription is upgraded.

**Stage 3 — Display**: Trade detail page shows an "HG Plan Analysis" card when an
`HgAnalysisResult` exists for the linked grail plan. Admin → HG Analysis page lists all
analyses and provides a "Run Batch" button that processes up to 20 unanalyzed trades.

---

## 6. Data Flow: CSV Upload to Database

```
1. User uploads CSV via /ingest (multipart POST)
   └── ingest.py route → CsvParser.parse_file()
       ├── reads row 1: "for 79967586SCHW (Contributory IRA)" → account_number, account_name
       ├── detects section boundaries ("Equities", "Options", etc.)
       ├── normalises column headers via COL_ALIASES
       ├── filters TRIGGERED/REJECTED rows
       └── emits list of record dicts with account_number attached

2. NdjsonIngester.ingest_records(records)
   ├── validates each record via NdjsonRecord (Pydantic)
   │   ├── generates unique_key
   │   ├── parses option fields (exp_date, strike, right)
   │   └── rejects invalid records (logged, not fatal)
   ├── _get_or_create_account() per account_number → accounts.account_id
   ├── bulk UPSERT into trades (INSERT … ON CONFLICT DO UPDATE)
   ├── session.commit()
   └── PositionTracker.reprocess_positions_for_symbols(user_id, affected_symbols)
       ├── deletes positions only for uploaded symbols
       ├── loads all historical fills for those symbols (ordered by timestamp)
       ├── rebuilds positions in memory (single-pass, no DB reads)
       ├── bulk UPSERT positions
       └── _expire_worthless_options() — zeroes out expired option positions AND inserts a
           synthetic TO CLOSE trades row for each expired leg (§5.12), so step 3 below has
           something to pair it against

3. (back in ingest.py route, after ingest_records returns)
   TradeCompletionEngine.reprocess_completed_trades_for_symbols(user_id, affected_symbols)
   ├── unlinks executions for the uploaded symbols only
   ├── deletes completed_trades for those symbols only
   ├── re-groups executions → new CompletedTrade rows (scoped to those symbols)
   └── re-links trade_annotations via natural key (user_id, symbol, opened_at), scoped to those symbols
```

---

## 7. Current Feature Inventory

### Web UI
| Feature | Route | Notes |
|---|---|---|
| Dashboard | `/` | Total P&L, win rate, profit factor, avg win/loss, avg trade, largest win/loss, max win/loss streak, trade counts, equity curve. Defaults to "All time" on load. Account filter dropdown. Profit factor = total winning P&L ÷ \|total losing P&L\|; null when no losers. |
| Trades list | `/trades` | Account column shows the account name, falling back to the account number when unnamed (issue #54). Sort by any column, filter by symbol/date range/account, pagination (per_page persisted in session). Account filter preserved across sort and pagination links. Bulk delete: "Select to Delete" mode enables row checkboxes and a "Select All" toggle; confirms then permanently deletes selected trades, their executions, and their annotations, and reprocesses affected positions. |
| Trade detail | `/trades/<id>` | Execution breakdown, annotation form, prev/next navigation, Grail plan link with copy-to-clipboard. The Notes editor always shows its scrollbar and leaves blank scroll room below the last line so text is easy to append (issue #53). When an `HgAnalysisResult` exists for the linked grail plan, an "HG Plan Analysis" card shows entry touch type, TP1/TP2 outcome, MFE/MAE, and actual vs plan comparison. "Analyze HG Plan" / "Re-analyze" button triggers hydration + evaluation inline. |
| Trade annotation | `/trades/<id>/annotate` | Pattern (managed dropdown + inline create), source, stop price, notes, ATM Engaged (managed dropdown + inline create via `atm_option_id` FK) |
| Positions | `/positions` | All positions with open/closed status, filter by symbol/account. Rows link to a per-position detail page. |
| Position detail | `/positions/<id>` | Fill-by-fill history for one position (Tier 1 `trades`, chronological) with running quantity and per-fill realized P&L; fills that are part of a sealed round-trip link out to `completed_trades`, fills still building toward a full close are labeled "still open." Surfaces partial-close P&L that has no `completed_trades` row of its own (issue #43). |
| CSV upload | `/ingest` | Drag-and-drop Schwab CSV, NinjaTrader `-exec.csv` (account read from either an `Account display name` or `Account` column, issue #54), or NDJSON; file format auto-detected; shows insert/update counts; inline error display |
| Admin: users | `/admin/users` | Create, deactivate, regenerate API key; pill sub-nav to export (admin-only) |
| Admin: market data | `/admin/market-data` | Three tabs: (1) list option trades missing `underlying_at_entry` with one-click Polygon.io enrichment; (2) fetch 1m/5m/15m OHLCV bars for any symbol and date range; (3) Explore OHLCV — summary stats, HG plan coverage table, schema reference, free-form SELECT query box (500-row cap). Admin-only. |
| Admin: HG analysis | `/admin/market-data/hg-analysis` | Lists all `HgMarketDataRequest` rows with fetch status and linked `HgAnalysisResult` outcomes. "Run Batch (up to 20)" triggers hydration + evaluation for all unanalyzed grail-linked trades. Admin-only. |
| Admin: Grail Plan Browser | `/admin/grail-plans` | Browse and analyze grail plans directly from the `grail_files` DB. Filter by symbol, date range, asset type. Per-plan "Analyze" / "Re-analyze" buttons. Configurable batch analyzer: enter a count, click "Analyze Next N" — SSE streams per-plan results; client-side countdown handles the 60s inter-batch wait (no long-lived connection held open); rate-limited or `no_data` plans are retried on the next batch. Outcome badges: success, failure, inconclusive, no entry, no data, no subscription. Aggregate stats (entry reached %, success/failure/inconclusive %). Admin-only. |
| Admin: export | `/admin/export` | Export all manually entered data as JSON (format v3.0): trade annotations (grouped by account) + journal notes. Per-user selection. Natural keys documented in `export_metadata.schema` for re-import. Admin-only. |
| Journal | `/journal` | Timestamped free-form notes (EasyMDE markdown editor, title optional). List shows newest first with snippet. Not trade-linked. Included in export. Pasting rich text (HTML clipboard content, e.g. a table copied from an LLM chat) is converted to Markdown on paste — see §5.13. |
| Notepad | `/notepad` | Pre-/post-trade thought capture (EasyMDE, same rich-paste-to-Markdown behavior as Journal, §5.13), independent of any trade until matched. The navbar item is a split control: the label links to the list, a caret dropdown links straight to `/notepad/new` (issue #48). List with All/Unmatched/Matched filter + symbol search. Matching (from either the notepad entry's "Attach to Trade…" picker or the trade detail page's "Attach existing note" control) appends the entry's body into that trade's annotate `trade_notes` field rather than just linking it — see §5.9. Not included in export. |
| About | `/about` | Release notes parsed from RELEASE_NOTES.md; Bootstrap accordion; current release badged |
| Backtest runs | `/backtest` | List with filter bar (strategy, underlying, entry time, spread width), sortable columns, summary stat cards (best win rate, best profit factor, avg win rate across filtered runs), status badges, pagination. |
| Backtest detail | `/backtest/new`, `/backtest/<id>` | Create/edit form: Parameters section (strategy, underlying, entry style, entry time, width, DTE, strike selection, profit target, stop rule, date range, tool, status), Leg Management Rules inline CRUD (add/edit/delete per-leg early-exit rules), Results section (10 aggregate fields), EasyMDE notes. Inline "Add new…" for strategy type and underlying. Defaults seeded on first use. |
| Settings | `/settings` | User preferences; manages setup patterns, signal sources, ATM Engaged options, backtest strategy types, and backtest underlyings (create, edit, deactivate, reactivate — each showing use count). Deactivate always succeeds even when `backtest_runs` reference the entry (flash message notes the reference count) rather than being hard-blocked; reactivate restores an inactive entry. `/backtest` and its edit form's dropdowns include the run's current type/underlying even when inactive, marked "(inactive)" (issue #45). |
| JSON API | `/api/dashboard`, `/api/trades` | For external tooling; dashboard endpoint accepts `?account=` filter |

### CLI
| Command group | Key commands |
|---|---|
| `ingest` | `file`, `batch` (glob), `--dry-run` |
| `db` | `migrate`, `status`, `reset`, `process-trades [--symbol] [--reprocess]` |
| `report` | `trades`, `positions`, `dashboard [--date-range] [--format json]` |
| `pattern` | `annotate`, `list`, `performance` |
| `notes` | `add`, `show`, `edit` |
| `users` | `list`, `create`, `deactivate`, `reactivate`, `make-admin`, `delete`, `regenerate-key` |
| `config` | `setup`, `show`, `validate`, `migrate` |

### Authentication
- Session login (username + password hash) for web UI
- API key (SHA256-hashed, stored in `users.api_key_hash`) for CLI and API
- Admin mode via `ADMIN_MODE_ENABLED=true` env var for initial setup
- All data fully isolated by `user_id` FK on every table

---

## 8. Configuration

Two-tier TOML system designed for `uv tools install` (isolated environments):

```
~/.config/postgres/default.toml    — shared PostgreSQL server credentials
~/.config/trading-journal/config.toml  — app config with named profiles (prod/dev/test)
```

Profiles select the database name. The same PostgreSQL server is used across profiles.
Priority: env vars → profile → app config → shared postgres config → legacy .env → defaults.

The legacy `.env` file still works but prints a deprecation warning. Run
`trading-journal config migrate` to convert.

---

## 9. Infrastructure

- **Web server:** gunicorn (30s worker timeout) behind Nginx, managed by Dokploy
- **Container:** `Dockerfile` + `docker-compose.yml` (bind-mounts source, connects to remote DB); `gunicorn.ctl` socket for graceful reloads
- **Database:** PostgreSQL 14+ on remote server (`192.168.1.249:32768`)
- **Migrations:** Alembic (`alembic/versions/`)
- **Dependency management:** `uv` (`pyproject.toml` + `uv.lock`)
- **Test suite:** pytest (`tests/`)
- **DB query/backup tool:** `tools/psql/psql.py` — a self-contained `uv run` CLI (reads `.env` two directories up, so it works from anywhere) for running arbitrary SQL against the trading-journal database. `--format json` is the standard way to snapshot a table before a destructive operation, e.g. `uv run tools/psql/psql.py -f json -l <count+100> "SELECT * FROM trades" > backups/<name>/trades.json`. Local backup dumps go in `/backups/` (gitignored, not version-controlled).

**Caution — the container bind-mount has no isolation.** `docker-compose.yml`'s `.:/app` mount means `/app` *inside* the app container **is** the project root on the host, not a copy. `docker exec <container> rm ...` (or any other destructive filesystem command) run against `/app` deletes real host files — including anything under `/backups/`. Treat any `docker exec rm` on this project exactly as you would the same command run directly on the host.

---

## 10. Known Limitations and Open Problems

### Multi-account support (complete)
The `accounts` table, `CsvParser` account-line parsing, `account_id` FKs on all three
tiers, and web UI account filters on both `/trades` and `/positions` are all implemented.
Trade grouping and position tracking are both account-scoped: fills from different accounts
for the same symbol produce separate `CompletedTrade` and `Position` rows.
The `unique_position_per_user` constraint now includes `account_id`. Null-account positions
(NDJSON uploads without account info) continue to group together correctly via code logic.

### Trade completion is symbol-scoped (fixed)
`TradeCompletionEngine.reprocess_completed_trades_for_symbols(user_id, symbols)` rebuilds
completed trades only for the symbols present in the uploaded file — the same pattern as
`PositionTracker.reprocess_positions_for_symbols` (§5.3). The CSV upload route
(`ingest.py`) now calls this scoped method instead of `reprocess_all_completed_trades`,
which remains available for full rebuilds (e.g. admin/manual reprocessing) but is no
longer on the upload hot path.

### No real-time data
All data is file-import only. There is no connection to live broker APIs. Historical
OHLCV bars are fetched on demand from Polygon.io (`market_data.py`) and cached in
`ohlcv_price_series`. `underlying_at_entry` on `trade_annotations` is auto-populated
for option trades on every CSV upload (when `MASSIVE_API_KEY` is set), and can also
be backfilled manually via Admin → Market Data. HG plan analysis (TP1/TP2 reach,
MFE/MAE, entry touch type) is implemented via the HG pipeline (§5.6). VIX context
analysis is not yet implemented.

### 5.9 Notepad entries — append-only merge into trade_annotations (issue #33)

`notepad_entries` exists so a trader can capture thoughts in real time while in a trade,
before that trade has been materialized by a CSV import. An entry is independent of any
trade until explicitly matched.

Matching is an **append, not a link**: `annotation_service.merge_notepad_entry()` calls
`get_or_create_annotation()` (the same natural-key-resilient lookup trade annotations use,
§5 above) and appends the entry's body onto that annotation's `trade_notes` field with a
timestamped separator, rather than creating a hard foreign-key relationship that a trader
would need to navigate to read the note. This lets multiple pre-trade entries — plus
anything typed directly into the annotate form — accumulate into one place per trade.
`notepad_entries.matched_trade_id` is a convenience FK (`ON DELETE SET NULL`) only; like
`trade_annotations`, the durable record of a match is the natural key
(`matched_symbol`, `matched_opened_at`), so a `completed_trades` rebuild can't silently
orphan a matched entry. There is no "unmatch" — since the merge already happened as a text
append (and the annotation may have been edited further since), there's nothing clean to
reverse; deleting a notepad entry only removes the archival capture, never the merged text.

`get_or_create_annotation()` itself was relocated from `trades.py` into a shared
`annotation_service.py` module so both `routes/trades.py` (the existing annotate form) and
`routes/notepad.py` (the new notepad blueprint) call the same lookup/creation logic.

### 5.7 Grail Plan Browser analysis pipeline

`grail_analyzer.py: run_grail_plan_analysis()` is the plan-centric counterpart to the
trade-linked HG pipeline (§5.6). Instead of starting from a matched trade, it starts from
a `grail_files` plan ID directly. It is used exclusively by the Admin → Grail Plan Browser.

**Flow**: look up plan in `grail_files` → compute fetch window (plan_created_at − 90m
through + 120m) → fetch 1m bars via `MassiveClient` (equity) or `fetch_futures_window_bars`
(futures, which returns `no_subscription` when the Polygon subscription lacks futures
coverage) → upsert into `ohlcv_price_series` → run zone-based bar scan → write
`GrailPlanAnalysis` row. Idempotent: re-runs only if outcome is `no_data` or `force=True`.

**Outcome values** (`grail_plan_analyses.outcome`):
- `no_data` — bars unavailable; safe to retry
- `no_entry` — bars available but entry zone never touched
- `success` — entry zone touched, TP1 zone hit before stop zone
- `failure` — entry zone touched, stop zone hit before TP1
- `inconclusive` — entry zone touched, neither TP1 nor stop reached in window
- `invalid` — plan lacks required zone fields (entry/stop/TP1 low+high all present is required)

`bars_expected` is computed by counting 1-minute NYSE market-hours slots in the fetch
window (`expected_market_bars()`) so partial-data fetches can be distinguished from
complete ones (when `bars_fetched < bars_expected`).

### 5.10 Account Statement price sign correction

Schwab exports two CSV formats: the daily "Today's Trade Activity" report and the broader
"Account Statement" (which `normalize_section_name()` maps onto the same section names via
`SECTION_NAME_NORMALIZATION`, e.g. `Account Trade History` → `Filled Orders`). The Account
Statement's `Account Trade History` section aggregates same-timestamp partial fills into a
single summary row, and computes that row's price as `total cash flow / signed qty`. Cash
flow and signed quantity use opposite sign conventions (BUY: cash negative, qty positive;
SELL: cash positive, qty negative), so the quotient is always negative regardless of trade
direction — a real per-share stock/ETF execution price is never negative. The daily
TradeActivity export never aggregates fills this way, so this is specific to Account
Statement imports.

`build_order_record()` corrects this for `STOCK`/`ETF` fills: a negative `price`/`net_price`
is replaced with its absolute value, a warning is logged, and `price_sign_corrected` /
`net_price_sign_corrected` is appended to the record's `issues` list (issue #38). Option
premiums are excluded from this correction — they can legitimately be negative (net debit
conventions).

**Recovery note (issue #39):** because `net_price` is part of `trades.unique_key` (§5.2), a
row already ingested by pre-fix code has the *old* (wrong-sign) price baked into its key.
Re-importing the same file after the fix computes a *different* key for that same physical
fill, so `ON CONFLICT DO UPDATE` doesn't match the old row — it inserts a new, correctly-signed
row alongside the stale one instead of replacing it. The stale row is left orphaned
(`completed_trade_id` never resolves), and the extra phantom quantity it contributes can
prevent `TradeCompletionEngine`'s running-quantity grouping (§5.4) from ever returning to
exactly zero, silently dropping a `CompletedTrade` that should exist — with no warning logged.
This is a one-time transition cost, not an ongoing bug: it happens only when re-importing data
that predates a code change to a value feeding `unique_key` (`exec_time`, `symbol`, `side`,
`qty`, or `net_price`). Recovery is manual — identify the stale row (opposite-signed
counterpart of a newer row for the same `exec_time`/`symbol`/`side`/`qty`), delete it, then
re-trigger scoped reprocessing (re-upload the file, or call
`TradeCompletionEngine.reprocess_completed_trades_for_symbols` /
`PositionTracker.reprocess_positions_for_symbols` directly for the affected symbols) — the same
recovery shape as the issue #20/#23 `spread_order_tag` staleness note in §5.8.

---

### 5.11 Historical duplicate-fill cleanup (issue #30) — classification pitfalls

A one-time data cleanup removed 118 duplicate `trades` rows left over from before the
cross-file dedup fix (§5.2, issue #31) existed. Re-deriving the duplicate set surfaced three
classification pitfalls worth knowing if a similar cleanup is ever needed again:

1. **Scope duplicate detection per `user_id`.** Two different users' data can coincidentally
   share identical `(symbol, exec_timestamp, side, qty, net_price)` — not a bug, just two
   people trading the same thing at the same price. Grouping across users produces false
   positives.
2. **`qty` sign is not a reliable grouping key on its own.** Some legacy rows store `qty`
   signed (negative for a SELL); current code always stores it as a positive absolute value
   with direction carried by `side` (§ `_convert_to_trade_data`). The same physical fill can
   exist twice with opposite-signed `qty` across two source files, invisible to an exact-tuple
   duplicate query — grouping on `(symbol, exec_timestamp, side, ABS(qty), net_price)` is
   needed to catch this class.
3. **Which duplicate row to keep must respect `account_id` continuity, not just `qty` sign
   or file recency.** `PositionTracker._get_or_create_position` matches a position by exact
   `account_id`, so keeping a CLOSE-leg duplicate whose `account_id` doesn't match its
   OPEN-leg sibling breaks open/close pairing — surfaces as "TO CLOSE trade appears before any
   TO OPEN" / "Cannot close position" warnings during `reprocess_positions_for_symbols`. The
   fix is to keep whichever duplicate's `account_id` matches the rest of that position's fill
   history, not the newer or better-attributed-looking row.

After cleanup, `TradeCompletionEngine.reprocess_completed_trades_for_symbols` and
`PositionTracker.reprocess_positions_for_symbols` were re-run for the affected symbols per the
standard reprocessing pattern (§5.3); `trade_annotations` re-linked correctly via the natural
key `(user_id, symbol, opened_at)`, unaffected by `completed_trade_id` changing across the
rebuild.

---

### 5.12 Expired option legs synthesize a closing Trade row (issue #47)

`_expire_worthless_options` (§5, §6) used to close out an expired option purely by updating
the `positions` row (Tier 3) — zeroing `current_qty`, setting `closed_at`. It never inserted
a corresponding `trades` (Tier 1) execution row. Combined with §5.8's old requirement that a
close group's strike set exactly equal the open group's, a multi-leg spread where some legs
closed manually and others expired worthless had no execution record for the expired legs and
no matching close group for the rest — it silently vanished from `/trades` entirely even
though `/positions` correctly showed flat, since Position tracking nets each leg independently
rather than per-spread.

`_insert_synthetic_expiration_trade()` in `positions.py` now inserts a `TO CLOSE` Trade row
(price 0, `event_type='fill'`, `platform_source='SYSTEM'`, `order_type='EXPIRE'`) whenever an
option position is expired, so `TradeCompletionEngine` has something to pair against the
opening leg(s). The synthetic row only gets a `spread_order_tag` when the leg being closed was
itself opened as part of a multi-leg spread (looked up from the matching `TO OPEN` row); a
plain single-leg expiration is left with no tag so it flows through the standard per-instrument
cycle matching (§5.4) instead of the spread path (§5.8). §5.8's matching algorithm was
generalized at the same time to pool close-side legs across tags/orders and match them to an
open group leg-by-leg, rather than requiring one close group to cover the whole spread — see
§5.8 point 3 for the current algorithm.

**Backfill for pre-existing gaps:** `PositionTracker.backfill_expired_option_closes(user_id)`
retroactively synthesizes the missing closing row for option positions that were already
expired (and therefore already zeroed — `current_qty`/`avg_cost_basis` on the `positions` row
can no longer be used to reconstruct the leg) before this fix existed. For each already-closed
OPTION position whose `exp_date` has passed, it walks that leg's full raw Trade history and
computes the signed exposure still unaccounted for (same signed-quantity convention as §5.4's
cycle matching); a non-zero remainder means a closing execution is missing, and a single
`TO CLOSE` row sized to exactly flatten it is synthesized. Positions already fully represented
at Tier 1 (shortfall of zero) are left untouched. Running this once for the affected user
surfaced 31 previously-invisible expired legs and completed 168 trades across SPX, SPY, GM,
NVDA, and PLTR that had never appeared in `/trades`.

---

### 5.13 Rich-text paste into markdown editors (issue #55)

Journal and Notepad editors are EasyMDE (CodeMirror), which only reads the `text/plain` clipboard
flavor — pasting a table from a web page or LLM chat window flattened it into one cell per line.
`static/js/rich-paste.js: enableRichPaste(easyMDE)` hooks CodeMirror's `paste` event; when the
clipboard carries `text/html` it strips non-content nodes (style/script/meta/link/svg/button),
converts the rest to Markdown with Turndown plus its GFM plugin (pipe tables, fenced code, ATX
headings, `-` bullets), and inserts the result at the cursor. Plain-text pastes, and HTML that
converts to nothing, fall through to the default paste. Turndown and the GFM plugin load from
jsDelivr CDN (same as EasyMDE) in `journal/detail.html` and `notepad/detail.html`. Stored format
is still Markdown, so there is no schema or export change.

---

### Grail Plan Browser batch: client-side wait architecture
The batch analyzer avoids long-lived SSE connections (which nginx would drop at
`proxy_read_timeout`, default 60s) by keeping each HTTP request short: the server
processes one sub-batch of up to 5 plans and closes immediately, returning `elapsed_secs`.
The client computes `waitSecs = max(1, ceil(62 − elapsed_secs))` and uses `setInterval`
for the countdown — no open connection is held during the wait. A fresh HTTP POST starts
the next sub-batch. Plans with `outcome='no_data'` are excluded from the "already analyzed"
set so they are retried on subsequent batches.

### Single brokerage source
The parser understands Schwab CSV format only. Other brokerages would require a new parser
producing the same `NdjsonRecord` schema.

### Annotation re-linking is best-effort
After a full `completed_trades` rebuild, annotations are re-linked by matching
`(user_id, symbol, opened_at)`. If two trades for the same symbol open at exactly the
same millisecond (unlikely but possible with partial fills), one annotation may attach to
the wrong trade.

---

## 11. File Map (Key Files Only)

```
trading_journal/
├── models.py               SQLAlchemy ORM — all 16 tables
├── ingestion.py            NdjsonIngester — ingest pipeline entry point
├── csv_parser.py           CsvParser — Schwab CSV → record dicts
├── ninjatrader_parser.py   NinjaTraderParser — NinjaTrader exec CSV → record dicts (FUTURES)
├── schemas.py              NdjsonRecord pydantic schema + unique_key generation
├── trade_completion.py     TradeCompletionEngine — groups fills into completed trades, incl. multi-leg spread matching (§5.8)
├── positions.py            PositionTracker — avg cost basis, bulk UPSERT, option expiry (incl. synthetic closing trade + backfill, §5.12)
├── dashboard.py            DashboardEngine — metrics aggregation
├── date_range.py           parse_date_range() — shared date-range string grammar (today/Nd/single date/explicit or open-ended range), used by DashboardEngine and /trades filtering
├── market_data.py          MassiveClient (Polygon.io); enrich_missing_underlying_prices; enrich_trades_by_ids; fetch_window_bars; fetch_futures_window_bars
├── hg_hydration.py         hydrate_hg_plan() — fetch bars for a grail plan → ohlcv_price_series + HgMarketDataRequest
├── hg_evaluator.py         evaluate_hg_plan() — bar-scan evaluator → HgAnalysisResult
├── grail_analyzer.py       run_grail_plan_analysis() — combined hydrate+evaluate entry point used by Grail Plan Browser batch; routes FUTURES asset_type to fetch_futures_window_bars
├── grail_connector.py      Read-only connector to external grail_files DB; list_grail_plans, fetch_grail_plan_full, find_grail_match, batch_grail_coverage
├── config.py               Two-tier TOML config loader
├── database.py             db_manager singleton, session context manager
├── authorization.py        AuthContext — current-user thread-local
├── annotation_service.py   get_or_create_annotation() (natural-key-resilient TradeAnnotation lookup, shared by trades.py and notepad.py); merge_notepad_entry() — appends a NotepadEntry's body into a trade's annotation notes
├── duplicate_detector.py   Cross-user duplicate detection before ingest
├── observability.py        UploadPerfLogger — sends per-stage timing events to OpenObserve over HTTP; disabled by default (UPLOAD_PERF_LOGGING_ENABLED); no-op when disabled or when OpenObserve is unreachable
│
└── web/
    ├── __init__.py         Flask app factory
    ├── templates/          Jinja2 templates
    ├── static/js/rich-paste.js  enableRichPaste() — HTML clipboard → Markdown for EasyMDE editors (§5.13)
    ├── static/img/         favicon.svg / favicon.ico / apple-touch-icon.png, linked from base.html (issue #46)
    └── routes/
        ├── auth.py         /login, /logout
        ├── dashboard.py    /
        ├── trades.py       /trades, /trades/<id>, annotate, delete, grail-plan, hg-analyze, attach-note (merge a notepad entry in)
        ├── positions.py    /positions, /positions/<id> (fill history detail)
        ├── ingest.py       /ingest (CSV upload)
        ├── admin.py        /admin/users, /admin/market-data, /admin/market-data/hg-analysis, /admin/market-data/hg-batch, /admin/grail-plans, /admin/export
        ├── journal.py      /journal — list, create, detail/edit, delete
        ├── notepad.py      /notepad — list, create, detail/edit, delete, match-picker, match (attach-and-merge)
        ├── about.py        /about (release notes)
        ├── settings.py     /settings (patterns, sources, ATM options, backtest strategy types, backtest underlyings)
        ├── backtest.py     /backtest — list, new, detail/edit, delete, leg-rules CRUD
        └── api.py          /api/*

main.py                     Click CLI entry point
wsgi.py                     gunicorn entry point; calls load_dotenv() so .env vars reach os.environ
alembic/versions/           Migration history (latest: 2026_07_29_notepad_entries — adds notepad_entries table)
docs/vertical-put-debit-spread.md  Spread support design doc and worked example
docs/openobserve-upload-logging.md  Upload perf logging setup: env vars, event reference, query examples
docker-compose.openobserve.yml  Dev-only OpenObserve container for upload performance diagnosis
openobserve-up.sh           Starts the OpenObserve container (docker compose -f docker-compose.openobserve.yml up -d)
up.sh                        Starts the main app stack (docker compose up -d)
tools/psql/psql.py          Standalone DB query CLI for diagnostics — uv-run script, no project venv changes; reads DB creds from .env; table/csv/json output
RELEASE_NOTES.md            Release history; parsed by /about route
```

---

## 12. Sibling Projects

| Project | Location | Role |
|---|---|---|
| schwab-csv-to-json | `../schwab-csv-to-json` | Original Schwab CSV → NDJSON converter (now superseded by built-in CsvParser, but still used for NDJSON batch workflows) |
| save-grail-json | separate repo | Writes pre-trade JSON plans to the `grail_files` PostgreSQL database; this app reads them read-only. April 2026: added pre-extracted columns `entry_low/high`, `stop_low/high`, `tp1_low/high`, `tp2_low/high`, `entry_direction`; corrected `entry_price` to source from `ideal_zone.mid`. |
