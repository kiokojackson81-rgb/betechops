# Nairobi receipt stock management implementation plan

## Scope and rollout

- Use the existing shared product catalogue and separate branch inventory balances. Create or identify Nairobi as an active POS branch and assign Benjamin and the appropriate staff before enabling the workflow.
- Record the feature activation time in durable configuration. Require stock allocation only for Nairobi receipts created on or after activation; do not retroactively change existing receipts or completed payroll periods.
- Import opening balances only after physical stock verification and duplicate SKU review. Do not silently copy the legacy central product balance into a branch.

## Staff workflow

- On receipt history and the sales breakdown, display pending, partially allocated, allocated, or correction required. Open the same allocation dialog from either location.
- For every receipt line record quantities by source: Nairobi internal stock, external purchase, exchange, damage, or a Mombasa request. Allow a line to combine sources and allow actual components to be mapped to a kit line. Exchange and damaged items reduce the relevant internal stock immediately.
- Internal items must refer to existing Nairobi stock and deduct atomically. External items may use a receipt item or a typed description; buying cost can be supplied later. No inventory is deducted for an external purchase.
- Keep staff attribution, source, quantities, timestamps, and notes. An item must be fully accounted for before its receipt is marked allocated. Prevent negative balances, duplicate allocation, and duplicate retry effects.
- Submitted allocations are effective immediately and enter a review queue for Benjamin or an administrator. Corrections must preserve history, reverse only the affected stock movements, and update the commission state.

## Mombasa requests and transfers

- Link requests to a receipt and show their status. Confirmed Mombasa dispatch deducts Mombasa once; Nairobi receipt of goods is recorded separately, with stock in transit until accepted.
- Do not count the same unit both as Nairobi stock and as an external item. The receipt remains pending for quantities that have only been requested and not allocated.
- Extend the current Mombasa-to-Nairobi transfer, which currently records only the outgoing deduction, without replaying historical transfers as incoming stock.

## Commission and reports

- Apply the commission stock gate in the shared server-side calculation used by staff, admin, payroll and exports; a UI badge alone cannot enforce eligibility. Keep payment, order, delivery and project completion rules intact. Do not block profit calculation while stock allocation is pending when the buying price is already available.
- Preserve existing sales recognition dates and carried-forward rules. Show stock completion independently from buying-price completeness, and explain why a commission is pending.
- External items can be recorded before their cost is known. Never treat a missing cost as zero profit evidence or change finalized payroll silently; profit-based amounts remain pending until the cost is available.

## Administration, security and audit

- Give authorized administrators a Nairobi branch inventory view with quantities, movements, stock takes, low-stock indicators and the review queue. Give Benjamin access through an explicit branch assignment, and restrict other staff to their own authorized branch and receipts.
- Use server-side validation and database transactions with uniqueness or locks for concurrent submissions. Preserve the original and correcting movements and the real actor during impersonation. Do not grant broad stock access based on names.
- Provide audit-friendly cancellation and correction flows, including cases where a deduction was already reviewed, a receipt was cancelled, or a transfer has been partially received.

## Verification

- Test internal, external and mixed lines; kit components; partial allocations; missing costs; insufficient stock; concurrent and repeated submissions; permissions and impersonation; exchanges and damage; transfers; corrections and cancellation.
- Test Nairobi activation boundaries, historical receipts, POD and project carry-forward, recognition dates, profit calculations, payroll and all shared report consumers. Reconcile available stock to its movement history.
- Stage the database migration and test with representative data before enabling the feature. Confirm a rollback and recovery procedure before deployment.
