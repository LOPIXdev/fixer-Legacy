<p align="center">
  <img src="https://github.com/user-attachments/assets/b9de24d8-dab2-4c56-b8af-2962d3bb1105" width="150" alt="FIXER Agent Character" />
</p>

# FIXER — From Browser Automation to Accountable Autonomy

> **A human-authorized task lifecycle and deterministic monitoring prototype, built from the lessons of an ambitious web-agent experiment.**

FIXER started as a web-oriented specialist in my personal AI-agent ecosystem: an assistant meant to take recurring online checks in ordinary Turkish and report back when a condition was met. Real browser experiments quickly exposed a harder engineering truth—**autonomy is not the absence of permission, and opening a webpage is not the same as obtaining a trustworthy observation.**

What began as a prompt-driven OpenClaw workspace evolved through Playwright helpers, a general browser-agent loop, and usage/quota instrumentation, before being recovered as a self-contained **Node.js + SQLite** demonstrator that proves explicit approval, separate activation, threshold latching, and cancellation without external web or model dependencies.

## The Story: What Broke When an Agent Met the Open Web

### 1. Request ≠ Permission, Navigation ≠ Truth (May 2026)

I initially built FIXER on OpenClaw and Telegram, moving mechanical task intake to a deterministic `before_dispatch` router after model latency and ambiguous standalone affirmations (`"onaylıyorum"`) proved too fragile for state transitions.

On the execution side, I progressed from controlled Playwright smoke helpers to a model-driven browser agent. Live tests immediately separated **tool execution** from **domain success**:

* **Mixed Real-World Outcomes:** Some live lookups returned structured answers (e.g., weather via `mgm.gov.tr` or currency rates), while others hit bot protection, 120–240s timeouts, wrong categories, or truncated action JSON.
* **Measure Before Optimizing:** Before tuning browser session reuse, I prioritized bandwidth and usage tracking (`usage_tracker.js`, `quota_manager.js`, `metrics_tracker.js`) so operating costs were visible rather than guessed—and deliberately postponed payment integration to focus on core reliability.
* **Verify the Artifact, Not the Recap:** A manual patch once corrupted source newlines across recent backups (forcing a verified rollback), and a late coding-agent recap claimed a routing cleanup that a direct terminal `grep` proved had not landed.

<p align="center">
  <img src="https://github.com/user-attachments/assets/068705ee-1686-4dd3-a396-2fcae72efdcc" width="280" alt="Historical FIXER Telegram output from May 19, 2026" />
</p>
<p align="center">
  <sub><em>Historical Telegram run (May 19, 2026) — successful live lookups alongside a hard stop on bot protection (<code>Site erişilemedi. Bot koruması aşılamadı.</code>), illustrating why browser execution and valid observation must be separated.</em></sub>
</p>

### 2. The Architectural Gap Behind the Recovery (Late 2026)

A static source audit of the May 18 Product V0.5 checkpoint uncovered the project's most instructive flaw: **the approved flight-task registry (`approved_manual_only`) and the independent price-alert worker (`active`) had no activation edge connecting them.** Both subsystems worked in isolation, yet the end-to-end user journey was disconnected.

Instead of redeploying fragile live scraping and old credentials, I recovered FIXER's core contract as an offline **Node.js + SQLite** prototype that closes that gap with a strict, testable state machine.

## Architecture Comparison

```text
[Historical Web-Agent Track · May 2026]
Telegram ──> OpenClaw (before_dispatch) ──> Task Registry (approved_manual_only)   [no activation edge]
                                        └── Independent Alert Store ──> Cron ──> Browser Agent ──> Telegram

[Recovered Local Track · Late 2026]
Turkish CLI ──> Validate Intake ──> Expiring Draft (15m) ──> Bound Approval (approved_manual_only)
                                                                      │
                                                           Separate Activation
                                                                      ▼
Authored TRY Fixture + Controlled Istanbul Clock ──> Due Check ──> SQLite Transaction
                                                                      ├── Check History
                                                                      ├── Latch State (arm / latch / re-arm)
                                                                      └── Local Alarm Outbox
```

## Recovered Prototype: What It Guarantees

* **Low-Friction Intake, High-Integrity Authority:** Natural Turkish requests produce an expiring draft ID; standalone `"Onaylıyorum"` is rejected, and approval creates a `approved_manual_only` task without starting execution.
* **Explicit Activation:** Monitoring begins only after a separate `takibi etkinleştir <task ID>` command.
* **Transactional Latch & Outbox:** Each due check, latch transition, and local alarm record commits inside a single SQLite transaction. Invalid or failed observations are recorded separately and **never** re-arm the latch.
* **Cancellation Preserves Audit History:** Cancelling a task stops all future due checks while keeping past observations and alarm reasons intact.

## Try the Local Demonstrator

Requires **Node.js 24+**. From the recovered release directory (`portfolio-release`), run the automated test suite and the scripted in-memory demo:

```sh
npm test
npm run demo
```

For the persistent interactive Turkish CLI (use `npm run reset` only to clear the local synthetic session):

```sh
npm start
```

### Synthetic Acceptance Scenario (`alarm-800`, strict `< 800 TRY`)

| Check (`Europe/Istanbul`) | Fictional Price | Condition (`< 800`) | New Local Alarm | Latch State |
| :--- | :---: | :---: | :---: | :--- |
| `2027-01-04 09:00` | `840 TRY` | No | `0` | Armed |
| `2027-01-04 18:00` | `780 TRY` | Yes | `1` | Latched (first match) |
| `2027-01-05 09:00` | `760 TRY` | Yes | `0` | Latched (suppressed) |
| `2027-01-05 18:00` | `830 TRY` | No | `0` | Re-armed (valid non-match) |
| `2027-01-06 09:00` | `790 TRY` | Yes | `1` | Latched (second match) |

* **Result:** **5 checks**, **2 local alarms**, **0 duplicate checks** on a repeated tick, and **0 checks** after cancellation.
* **Verification:** Final recovery acceptance recorded **13 passing automated tests** alongside manual PowerShell walkthrough verification.

## Scope, Limitations & My Role

* **Offline engineering demonstrator:** This repository does not fetch live prices, run a headless browser, send Telegram messages, or connect to payment providers. All price series are authored synthetic fixtures, and the local outbox is a persisted event record—not proof of external delivery.
* **Historical vs. current boundary:** Live Playwright experiments, usage/quota modules, and Telegram runs belong to the May 2026 archive; the recovered CLI intentionally isolates the task and monitoring state machine.
* **AI-assisted engineering:** I defined the product scope, authorization boundaries, and acceptance criteria, ran terminal and live-channel checks, and directed AI coding tools across planning, implementation, and recovery.
