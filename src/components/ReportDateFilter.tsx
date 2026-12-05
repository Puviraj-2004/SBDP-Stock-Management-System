"use client";

import { DatePickerInput } from "@/components/DatePickerInput";
import { Button, Input } from "@/components/ui";
import { useState } from "react";

export function ReportDateRangeFilter({ date, range, supplierId }: {
  date: string;
  range: { from: string; to: string } | null;
  supplierId?: string;
}) {
  const [error, setError] = useState(false);

  return (
    <form
      className="report-range-filter"
      action="/reports/daily"
      method="get"
      onChange={() => setError(false)}
      onSubmit={(event) => {
        const values = new FormData(event.currentTarget);
        if (String(values.get("from")) > String(values.get("to"))) {
          event.preventDefault();
          setError(true);
        }
      }}
    >
      <input type="hidden" name="date" value={date} />
      {supplierId ? <input type="hidden" name="supplierId" value={supplierId} /> : null}
      <label>From Date <Input type="date" name="from" defaultValue={range?.from ?? date} required className="report-date-input" /></label>
      <label>To Date <Input type="date" name="to" defaultValue={range?.to ?? date} required className="report-date-input" /></label>
      <Button type="submit" className="report-date-input">Apply</Button>
      {error ? <span className="report-range-error" role="alert">To Date must be on or after From Date.</span> : null}
    </form>
  );
}

export function ReportDateFilter({ value, supplierId = "" }: { value: string; supplierId?: string }) {
  return (
    <DatePickerInput
      ariaLabel="Pick a date"
      name="date"
      defaultValue={value}
      className="report-date-input"
      onDateChange={(date) => {
        if (!date) return;
        const params = new URLSearchParams({ date });
        if (supplierId) params.set("supplierId", supplierId);
        window.location.assign(`/reports/daily?${params.toString()}`);
      }}
    />
  );
}
