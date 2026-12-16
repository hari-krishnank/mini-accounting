---
description: Add a new voucher type end to end (posting rule, numbering, reports, tests, client form)
argument-hint: <TYPE-CODE> "<name; party side; Dr / Cr rule>"
---

Add a new voucher type to the mini accounting system.

Type: **$1**
What it does: $ARGUMENTS

Read AGENTS.md, SPEC.md §7 (types and posting rules), §9 (numbering) and §10 (lifecycle), then
`src/constants/voucherTypes.js` and `src/services/posting.js`. Copy the closest existing type
(CN and DN are mirror images of SI and PI). Do not invent a new pattern.

## Rules that must hold

- Every voucher balances: Σ debit = Σ credit, or `422 UNBALANCED`.
- Money is integer cents, computed through `src/services/money.js`; each line rounded half-up,
  then summed. No floats.
- The number (`DXB-<TYPE>-2026-00001`) is taken only on first post, inside the voucher's
  transaction. Drafts have `number: null`.
- Find system accounts by `systemKey`, never by name or code.

## Server, in this order

1. **Test first.** Add to `tests/posting.test.js`: post one voucher of the type with known lines
   and assert the exact ledger rows (account, party, Dr/Cr cents) and Σdr = Σcr. Add a numbering
   case (first post gets `-00001`) and a cancel case (reversal rows net to zero). Run them and
   see them fail.
2. `src/constants/voucherTypes.js`: add `{ name, partyType, mode }`.
3. `src/services/posting.js`: add the rule (`partySide`, `control`, `net`, `vat`) and the
   comment line at the top. Add any new system account to `src/constants/systemAccounts.js`
   and to the seed.
4. `src/services/report.service.js`: check P&L, the VAT report (taxable sales/purchases) and
   ageing (is it an invoice, or an unallocated credit?) treat the type correctly.
5. `src/routes/` and Swagger need no change unless the type has its own endpoint: the Swagger
   type enum is built from `VOUCHER_TYPE_CODES`.
6. Run `npx vitest run` (Node 20). All tests must pass. Never weaken an existing test.

## Client (`../mini-accounting-client`)

1. `src/api/types.ts`: add the code to `VoucherType`.
2. `src/lib/format.ts`: label and colour.
3. `src/features/vouchers/VoucherPrint.tsx`: the printed title.
4. The form picks its layout from `mode`, so it needs no new screen. Check the "+ New voucher"
   menu lists the type.
5. Run `npx tsc -b`, `npx oxlint` and `npm test`.

## Finish

- Add the type to the posting-rules table in README.md.
- Add one line to PROMPTS.md: `/new-voucher-type <code> …` and why.
- Report back: files changed, test output, and anything you were unsure about.
