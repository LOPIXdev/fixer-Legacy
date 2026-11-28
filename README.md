# FIXER R1 source workspace

This is the reviewed Product V0.5 source subset for rehabilitating FIXER's Turkish task intake and recurring conditional alerts. The project audit at ../R1_FIXER_TECHNICAL_AUDIT.md records archive membership, edits, and the runtime gaps.

- **monitoring-reference** contains the OpenClaw router, plugin schema, and recurring alert worker. The reference code preserves two distinct historical flows. Explicitly approved flight tasks are saved in the manual-only registry. General alarms use a separate alert store and a recurring check loop.
- **optional-browser-reference** contains Playwright diagnostics and price extraction fragments. The Playwright command entry point has been removed and the Python price parser uses the standard library.

Worker execution, host scheduling, browser invocation from the router, and external delivery are disabled in this source workspace. The planned fixture adapter, scheduler, local outbox, and user interface belong to rehabilitation.
