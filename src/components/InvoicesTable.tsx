"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Edit, Eye, Trash2 } from "lucide-react";
import { ConfirmSubmitButton } from "@/components/ConfirmSubmitButton";
import { DatePickerInput } from "@/components/DatePickerInput";
import { Badge, Input, Select, Table } from "@/components/ui";
import { deleteInvoiceAction } from "@/lib/actions";
import { displayDate } from "@/lib/dates";

type InvoiceRow = {
  id: string;
  date: string;
  shopName: string;
  invoiceType: "sale" | "opening";
  referenceNumber: string | null;
  sourceLabel: string;
  itemCount: number;
  amountLabel: string;
  paymentCount: number;
  paidStatus: "paid" | "partial" | "unpaid";
};

export type InvoiceFilters = { q: string; date: string; status: string; source: string };

export function InvoicesTable({ rows, filters }: { rows: InvoiceRow[]; filters: InvoiceFilters }) {
  const router = useRouter();
  const [draft, setDraft] = useState(filters);
  const [pending, startTransition] = useTransition();
  const latestFilters = useRef(filters);
  const requestedFilters = useRef(filters);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (pending || timer.current || latestFilters.current !== requestedFilters.current) return;

    const latest = latestFilters.current;
    if (latest.q.trim() === filters.q && latest.date === filters.date &&
      latest.status === filters.status && latest.source === filters.source) return;

    latestFilters.current = filters;
    requestedFilters.current = filters;
    setDraft(filters);
  }, [filters, pending]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function updateFilters(change: Partial<InvoiceFilters>, delay = 0) {
    const next = { ...latestFilters.current, ...change };
    latestFilters.current = next;
    setDraft(next);
    if (timer.current) clearTimeout(timer.current);

    function navigate() {
      timer.current = null;
      requestedFilters.current = next;
      const params = new URLSearchParams();
      for (const [name, value] of Object.entries(next)) {
        if (value.trim()) params.set(name, value.trim());
      }

      startTransition(() => router.replace(`/invoices${params.size ? `?${params}` : ""}`, { scroll: false }));
    }

    if (delay) timer.current = setTimeout(navigate, delay);
    else navigate();
  }

  return (
    <div className="grid gap-4" aria-busy={pending}>
      <div className="grid gap-2 md:grid-cols-[1fr_160px_160px_160px]">
        <Input value={draft.q} onChange={(event) => updateFilters({ q: event.target.value }, 300)} placeholder="Search shop, vehicle, reference, or amount" aria-label="Search invoices" />
        <DatePickerInput defaultValue={draft.date} onDateChange={(date) => updateFilters({ date })} ariaLabel="Filter invoice date" />
        <Select value={draft.status} onChange={(event) => updateFilters({ status: event.target.value })} aria-label="Filter payment status">
          <option value="">All statuses</option>
          <option value="unpaid">Unpaid</option>
          <option value="partial">Partial</option>
          <option value="paid">Paid</option>
        </Select>
        <Select value={draft.source} onChange={(event) => updateFilters({ source: event.target.value })} aria-label="Filter invoice source">
          <option value="">All sources</option>
          <option value="vehicle">Vehicle sale</option>
          <option value="opening">Old invoice</option>
        </Select>
      </div>

      <Table headers={["Date", "Shop", "Source", "Items", "Amount", "Payments", "Status", "Actions"]}>
        {rows.length === 0 ? (
          <tr><td colSpan={8} className="px-3 py-4 text-center text-muted">No invoices found.</td></tr>
        ) : null}
        {rows.map((invoice) => (
          <tr key={invoice.id}>
            <td className="px-3 py-2 tabular">{displayDate(invoice.date)}</td>
            <td className="px-3 py-2">{invoice.shopName}</td>
            <td className="px-3 py-2">
              <div>{invoice.sourceLabel}</div>
              {invoice.invoiceType === "opening" && invoice.referenceNumber ? (
                <div className="text-xs text-muted">{invoice.referenceNumber}</div>
              ) : null}
            </td>
            <td className="px-3 py-2 tabular">{invoice.itemCount}</td>
            <td className="px-3 py-2 tabular">{invoice.amountLabel}</td>
            <td className="px-3 py-2 tabular">{invoice.paymentCount}</td>
            <td className="px-3 py-2">
              <Badge tone={invoice.paidStatus === "paid" ? "green" : invoice.paidStatus === "partial" ? "amber" : "red"}>{invoice.paidStatus}</Badge>
            </td>
            <td className="px-3 py-2">
              <div className="flex items-center gap-2">
                <Link href={`/invoices/${invoice.id}`} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-white text-ink hover:bg-[#eeebe4]" title="View invoice" aria-label="View invoice">
                  <Eye size={15} />
                </Link>
                {invoice.invoiceType === "sale" && invoice.paymentCount === 0 ? (
                  <Link href={`/invoices/${invoice.id}/edit`} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-white text-ink hover:bg-[#eeebe4]" title="Edit invoice" aria-label="Edit invoice">
                    <Edit size={15} />
                  </Link>
                ) : null}
                {invoice.paymentCount === 0 ? (
                  <form action={deleteInvoiceAction}>
                    <input type="hidden" name="invoiceId" value={invoice.id} />
                    <ConfirmSubmitButton type="submit" message="Delete this invoice?" className="h-8 w-8 px-0" title="Delete invoice" aria-label="Delete invoice">
                      <Trash2 size={15} />
                    </ConfirmSubmitButton>
                  </form>
                ) : null}
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
