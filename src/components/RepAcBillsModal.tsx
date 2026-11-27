"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ExternalLink, Receipt, Search, Truck, X } from "lucide-react";
import { Button, Input, Table } from "@/components/ui";
import { displayDate, money } from "@/lib/dates";

export type AcBillItem = {
  id: string;
  invoiceDate: string;
  referenceNumber: string | null;
  shopName: string;
  vehicleName: string | null;
  totalAmount: number;
  paidAmount: number;
  balanceAmount: number;
  paidStatus: "unpaid" | "partial" | "paid";
};

export function RepAcBillsModal({
  repName,
  supplierName,
  vehicleName,
  bills = [],
  trigger
}: {
  repName: string;
  supplierName: string;
  vehicleName: string | null;
  bills: AcBillItem[];
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const totalOutstanding = useMemo(() => {
    return bills.reduce((sum, b) => sum + b.balanceAmount, 0);
  }, [bills]);

  const filteredBills = useMemo(() => {
    if (!search.trim()) return bills;
    const q = search.toLowerCase().trim();
    return bills.filter(
      (b) =>
        b.shopName.toLowerCase().includes(q) ||
        (b.referenceNumber && b.referenceNumber.toLowerCase().includes(q))
    );
  }, [bills, search]);

  return (
    <>
      {trigger ? (
        <span onClick={() => setOpen(true)} className="cursor-pointer">
          {trigger}
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition shadow-sm ${
            totalOutstanding > 0
              ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
              : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
          }`}
          title="View Rep's A/C Bills"
        >
          <Receipt size={14} className={totalOutstanding > 0 ? "text-amber-700" : "text-slate-500"} />
          <span>
            {totalOutstanding > 0
              ? `${money(totalOutstanding)} (${bills.length} A/C)`
              : "0 A/C Bills"}
          </span>
        </button>
      )}

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-lg border border-line bg-white shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-ink">A/C Bills (Credit / Outstandings)</h2>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                    {repName} ({supplierName})
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-3 text-xs text-muted">
                  <span className="inline-flex items-center gap-1">
                    <Truck size={13} className="text-slate-400" />
                    Assigned Vehicle: <strong className="text-ink">{vehicleName || "None"}</strong>
                  </span>
                  <span>•</span>
                  <span>Total Unsettled Invoices: <strong className="text-ink">{bills.length}</strong></span>
                </div>
              </div>

              <Button
                type="button"
                variant="secondary"
                className="h-8 w-8 px-0"
                onClick={() => setOpen(false)}
                aria-label="Close"
              >
                <X size={16} />
              </Button>
            </div>

            {/* Quick Metrics Bar */}
            <div className="grid grid-cols-3 gap-4 border-b border-line bg-slate-50/70 px-5 py-3">
              <div className="rounded-md border border-line bg-white p-3 shadow-xs">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
                  Total Pending to Collect
                </span>
                <p className="mt-1 text-lg font-bold text-amber-900">
                  {money(totalOutstanding)}
                </p>
              </div>

              <div className="rounded-md border border-line bg-white p-3 shadow-xs">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
                  Pending Invoices
                </span>
                <p className="mt-1 text-lg font-bold text-ink">
                  {bills.length} <span className="text-xs font-normal text-muted">Bills</span>
                </p>
              </div>

              <div className="rounded-md border border-line bg-white p-3 shadow-xs">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
                  Assigned Vehicle
                </span>
                <p className="mt-1 text-sm font-semibold text-emerald-800">
                  {vehicleName ? `🚚 ${vehicleName}` : "No Vehicle Assigned"}
                </p>
              </div>
            </div>

            {/* Search Bar */}
            <div className="border-b border-line px-5 py-3">
              <div className="relative max-w-sm">
                <Search className="absolute left-3 top-2.5 text-muted" size={15} />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by shop name or invoice ref..."
                  className="pl-9 h-9 text-xs"
                />
                {search ? (
                  <button
                    onClick={() => setSearch("")}
                    className="absolute right-3 top-2.5 text-muted hover:text-ink"
                    aria-label="Clear filter"
                  >
                    <X size={15} />
                  </button>
                ) : null}
              </div>
            </div>

            {/* Bills Table */}
            <div className="flex-1 overflow-y-auto p-5">
              <Table headers={["Date", "Shop Name", "Invoice Ref", "Vehicle", "Total", "Paid", "Balance to Collect", "Action"]}>
                {filteredBills.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-sm text-muted">
                      {bills.length === 0
                        ? "🎉 No pending A/C bills for this Sales Rep's vehicle. All clear!"
                        : "No bills match your search criteria."}
                    </td>
                  </tr>
                ) : (
                  filteredBills.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/50">
                      <td className="px-3 py-2 text-xs text-muted whitespace-nowrap">
                        {displayDate(b.invoiceDate)}
                      </td>
                      <td className="px-3 py-2 text-xs font-medium text-ink">
                        {b.shopName}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted">
                        {b.referenceNumber || "-"}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted">
                        {b.vehicleName || "-"}
                      </td>
                      <td className="px-3 py-2 text-xs tabular font-medium text-ink">
                        {money(b.totalAmount)}
                      </td>
                      <td className="px-3 py-2 text-xs tabular text-muted">
                        {money(b.paidAmount)}
                      </td>
                      <td className="px-3 py-2 text-xs tabular font-bold text-amber-900">
                        {money(b.balanceAmount)}
                      </td>
                      <td className="px-3 py-2">
                        <Link
                          href={`/invoices/${b.id}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 hover:underline"
                        >
                          View <ExternalLink size={12} />
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
              </Table>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between border-t border-line bg-slate-50/50 px-5 py-3">
              <div className="text-xs text-muted">
                Showing {filteredBills.length} of {bills.length} bills
              </div>
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
