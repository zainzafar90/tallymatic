# TezAccount

Multi-tenant accounting, inventory, and shop-counter ledger platform combining double-entry bookkeeping with multi-division settlement and dual-clock warranty tracking.

## Language

### Tenancy & Organization

**Organization**:
An independent business tenant whose books, stock, and users are strictly isolated from all other tenants.
_Avoid_: Workspace, company, account

**Branch**:
A physical shop counter, store, or office operating within one Organization.
_Avoid_: Store, outlet, site

**Business Unit**:
A separate profit-and-cash division inside one Organization that can share combined invoices with other divisions.
_Avoid_: Mini-business, department, category, segment

### Accounting & Settlement

**Nominal**:
A six-digit ledger account in an Organization's Chart of Accounts.
_Avoid_: GL code, ledger head, account

**Journal Entry**:
An immutable, balanced posting of debits and credits recording one financial event.
_Avoid_: Transaction, voucher log

**Invoice Slice**:
The portion of a combined Sales Invoice or Supplier Bill owed to or by a single Business Unit.
_Avoid_: Bucket, split, sub-invoice

**Tranche**:
An installment payment of arbitrary size applied against open Invoice Slices via Pro-Rata, Priority Waterfall, or Manual rules.
_Avoid_: Trench, partial payment

**Inter-Unit Clearing**:
An internal obligation recorded when a shared till collects cash for a Business Unit or when a late claim on one Business Unit offsets another Business Unit's open slice.
_Avoid_: Transfer, adjustment

**Contra Payment**:
A settlement that offsets a Customer receivable against a Supplier payable for the same linked counterparty.
_Avoid_: Netting, mutual settlement

**Post-Dated Cheque (PDC)**:
A future-dated cheque tracked off-ledger through Received, Presented, and Returned states that posts to the ledger only when Cleared.
_Avoid_: Pending cheque

### Inventory, Warranty & Claims

**Stock Lot**:
A received batch of a Product carrying a physical Shelf Expiry clock and a Supplier Shelf-Warranty clock.
_Avoid_: Batch record, shipment item

**Supplier Shelf-Warranty**:
The deadline by which an Organization can return sitting or defective stock from a Stock Lot to its Supplier.
_Avoid_: Vendor guarantee, panel expiry

**Quarantine Stock**:
Non-sellable inventory holding returned defective units awaiting Supplier RMA settlement or write-off.
_Avoid_: Claim bin, damaged stock

**Claim**:
A customer defect return resolved by Direct Swap, Invoice Credit, Partial Allowance, or Cash Refund, optionally linked to a Supplier RMA.
_Avoid_: Return ticket, warranty case

**Supplier RMA**:
A recovery claim submitted to a Supplier to replace, credit, or write off units held in Quarantine Stock.
_Avoid_: Vendor return

### Workspace Lenses

**Khata Lens**:
The merchant-facing party timeline view showing green receivable and red payable balances without accounting jargon.
_Avoid_: Simple view, shop view

**ERP Lens**:
The accountant-facing workspace exposing Nominals, Journal Entries, Trial Balance, P&L, and the parameterized report center.
_Avoid_: Admin view, advanced mode
