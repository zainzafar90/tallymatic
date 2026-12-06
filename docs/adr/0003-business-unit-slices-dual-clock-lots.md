# Generic Business-Unit Invoice Slices and Dual-Clock Stock Lots

Status: accepted

Combined invoices persist per-Business-Unit `invoice_unit_slices` so arbitrary customer tranches settle deterministically via Pro-Rata, Priority Waterfall, or Manual rules, with automatic `inter_unit_clearing_entries` when late claims exceed a unit's remaining balance. Every `stock_lot` carries two industry-agnostic clocks (`shelf_expiry_date` and `supplier_warranty_until`) so customer warranty windows can auto-cap against sitting supplier shelf-warranty deadlines across any retail or wholesale vertical.
