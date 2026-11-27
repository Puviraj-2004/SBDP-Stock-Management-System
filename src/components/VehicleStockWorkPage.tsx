"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { PackagePlus, RotateCcw, Search, Trash2, X } from "lucide-react";
import { BarcodeScanInput } from "@/components/BarcodeScanInput";
import { ConfirmSubmitButton } from "@/components/ConfirmSubmitButton";
import { DatePickerInput } from "@/components/DatePickerInput";
import { Badge, Button, Field, Input, Select } from "@/components/ui";
import { createVehicleLoadFormAction, createVehicleReturnFormAction, deleteVehicleReturnAction } from "@/lib/actions";

type VehicleOption = {
  id: string;
  nameOrNumber: string;
  rep?: {
    id: string;
    name: string;
    supplier?: { name: string } | null;
  } | null;
};

type VehicleStockRow = {
  batchId: string;
  productName: string;
  measurement: string;
  supplierName: string;
  barcode: string | null;
  itemCode: string | null;
  expiryLabel: string;
  balance: number;
};

type LoadBatchOption = {
  id: string;
  productId: string;
  productName: string;
  measurement: string;
  supplierName: string;
  barcode: string | null;
  itemCode: string | null;
  expiryLabel: string;
  warehouseBalance: number;
  repQuota?: number;
  repRemaining?: number;
};

type RecentLoad = {
  id: string;
  dateLabel: string;
  summary: string;
  batchId?: string;
};

type RecentReturn = {
  id: string;
  dateLabel: string;
  summary: string;
  notes: string | null;
};

type DialogMode =
  | { type: "load"; batchId?: string }
  | { type: "return"; row: VehicleStockRow }
  | null;

export function VehicleStockWorkPage({
  vehicles,
  selectedVehicleId,
  selectedVehicleName,
  assignedRepName,
  stockRows,
  loadBatches,
  recentLoads,
  recentReturns,
  today
}: {
  vehicles: VehicleOption[];
  selectedVehicleId: string;
  selectedVehicleName: string;
  assignedRepName?: string | null;
  stockRows: VehicleStockRow[];
  loadBatches: LoadBatchOption[];
  recentLoads: RecentLoad[];
  recentReturns: RecentReturn[];
  today: string;
}) {
  const [dialog, setDialog] = useState<DialogMode>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const router = useRouter();
  const selectedVehicle = selectedVehicleId ? `/operations/vehicle-stock?vehicleId=${selectedVehicleId}` : "/operations/vehicle-stock";

  useEffect(() => {
    setSearchQuery("");
  }, [selectedVehicleId]);

  const stockTotal = useMemo(() => stockRows.reduce((sum, row) => sum + row.balance, 0), [stockRows]);

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return stockRows;
    return stockRows.filter((row) =>
      row.productName.toLowerCase().includes(query) ||
      row.measurement.toLowerCase().includes(query) ||
      row.supplierName.toLowerCase().includes(query) ||
      (row.barcode && row.barcode.toLowerCase().includes(query)) ||
      (row.itemCode && row.itemCode.toLowerCase().includes(query))
    );
  }, [stockRows, searchQuery]);

  const filteredTotal = useMemo(
    () => filteredRows.reduce((sum, row) => sum + row.balance, 0),
    [filteredRows]
  );

  return (
    <div className="grid gap-5">
      <section className="flex flex-wrap items-end justify-between gap-3">
        <form className="grid gap-1.5">
          <label className="text-sm font-medium text-muted" htmlFor="vehicleId">Vehicle</label>
          <Select
            id="vehicleId"
            name="vehicleId"
            defaultValue={selectedVehicleId}
            className="min-w-64"
            onChange={(event) => router.push(`/operations/vehicle-stock?vehicleId=${event.target.value}`)}
          >
            {vehicles.map((vehicle) => (
              <option key={vehicle.id} value={vehicle.id}>
                {vehicle.nameOrNumber}
                {vehicle.rep ? ` (${vehicle.rep.name})` : ""}
              </option>
            ))}
          </Select>
          {vehicles.find((v) => v.id === selectedVehicleId)?.rep ? (
            <span className="text-xs text-emerald-800 font-medium">
              Assigned Rep: {vehicles.find((v) => v.id === selectedVehicleId)?.rep?.name}{" "}
              {vehicles.find((v) => v.id === selectedVehicleId)?.rep?.supplier
                ? `(${vehicles.find((v) => v.id === selectedVehicleId)?.rep?.supplier?.name})`
                : ""}
            </span>
          ) : null}
        </form>
        <Button type="button" onClick={() => setDialog({ type: "load" })} disabled={!selectedVehicleId || loadBatches.length === 0}>
          <PackagePlus size={16} />
          Load vehicle
        </Button>
      </section>

      <section className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold uppercase text-muted">Current stock</h2>
            {searchQuery.trim() ? (
              <Badge tone="green">
                {filteredRows.length} {filteredRows.length === 1 ? "batch" : "batches"}
              </Badge>
            ) : null}
          </div>
          <div className="text-sm font-medium text-muted">
            {searchQuery.trim() ? (
              <span>
                <strong className="text-accent font-semibold">{filteredTotal.toLocaleString()} units</strong>{" "}
                <span className="text-xs text-muted">(out of {stockTotal.toLocaleString()} total)</span>
              </span>
            ) : (
              <span>{stockTotal.toLocaleString()} units</span>
            )}
          </div>
        </div>

        {stockRows.length > 0 ? (
          <div className="relative flex items-center">
            <div className="pointer-events-none absolute left-3 flex items-center text-muted">
              <Search size={15} />
            </div>
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search product name, measurement, supplier, or barcode..."
              className="pl-9 pr-8 text-sm"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-[#eeebe4] hover:text-ink transition"
                title="Clear search"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            ) : null}
          </div>
        ) : null}

        {searchQuery.trim() && filteredRows.length > 0 ? (
          <div className="flex items-center justify-between rounded-md border border-accent/20 bg-[#f4f7f6] px-3.5 py-2 text-sm">
            <span className="text-muted">
              Total units for &quot;<strong className="text-ink">{searchQuery.trim()}</strong>&quot; in this vehicle:
            </span>
            <span className="font-semibold text-accent text-base tabular">
              {filteredTotal.toLocaleString()} units
            </span>
          </div>
        ) : null}

        <div className="overflow-hidden rounded-md border border-line bg-white">
          {stockRows.length === 0 ? (
            <div className="p-4 text-sm text-muted">
              No stock in this vehicle. Load stock to start selling.
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="p-4 text-center text-sm text-muted">
              No products matching &quot;<strong className="text-ink">{searchQuery}</strong>&quot; found in {selectedVehicleName}.
            </div>
          ) : (
            filteredRows.map((row) => (
              <div key={row.batchId} className="grid gap-3 border-b border-line p-4 last:border-b-0 md:grid-cols-[minmax(0,1fr)_120px_210px] md:items-center">
                <div>
                  <div className="font-semibold">{row.productName} {row.measurement}</div>
                  <div className="mt-1 text-sm text-muted">
                    {row.supplierName} - exp {row.expiryLabel}
                    {row.barcode || row.itemCode ? ` - ${row.barcode ?? row.itemCode}` : ""}
                  </div>
                </div>
                <div className="text-lg font-semibold tabular md:text-right">{row.balance} units</div>
                <div className="flex flex-wrap gap-2 md:justify-end">
                  <Button type="button" variant="secondary" onClick={() => setDialog({ type: "load", batchId: row.batchId })}>
                    Load more
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setDialog({ type: "return", row })}>
                    <RotateCcw size={15} />
                    Return
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="grid gap-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase text-muted">Recent loads</h2>
          <div className="text-sm text-muted">Newest first</div>
        </div>
        <div className="overflow-hidden rounded-md border border-line bg-white">
          {recentLoads.length === 0 ? (
            <div className="p-4 text-sm text-muted">No load records for this vehicle yet.</div>
          ) : (
            recentLoads.map((load) => (
              <div key={load.id} className="grid gap-3 border-b border-line p-4 last:border-b-0 md:grid-cols-[minmax(0,1fr)_130px] md:items-center">
                <div>
                  <div className="font-medium">{load.dateLabel}</div>
                  <div className="mt-1 text-sm text-muted">{load.summary}</div>
                </div>
                <Button type="button" variant="secondary" onClick={() => setDialog({ type: "load", batchId: load.batchId })}>
                  Load more
                </Button>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="grid gap-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase text-muted">Recent returns</h2>
          <div className="text-sm text-muted">Newest first</div>
        </div>
        <div className="overflow-hidden rounded-md border border-line bg-white">
          {recentReturns.length === 0 ? (
            <div className="p-4 text-sm text-muted">No return records for this vehicle yet.</div>
          ) : (
            recentReturns.map((vehicleReturn) => (
              <div key={vehicleReturn.id} className="grid gap-3 border-b border-line p-4 last:border-b-0 md:grid-cols-[minmax(0,1fr)_44px] md:items-center">
                <div>
                  <div className="font-medium">{vehicleReturn.dateLabel}</div>
                  <div className="mt-1 text-sm text-muted">{vehicleReturn.summary}</div>
                  {vehicleReturn.notes ? <div className="mt-1 text-xs text-muted">Note: {vehicleReturn.notes}</div> : null}
                </div>
                <form action={deleteVehicleReturnAction} className="md:justify-self-end">
                  <input type="hidden" name="returnId" value={vehicleReturn.id} />
                  <input type="hidden" name="redirectTo" value={selectedVehicle} />
                  <ConfirmSubmitButton
                    type="submit"
                    variant="danger"
                    className="h-9 w-9 px-0"
                    title="Delete return"
                    aria-label="Delete return"
                    message="Delete this return record? Vehicle and warehouse stock will update."
                  >
                    <Trash2 size={15} />
                  </ConfirmSubmitButton>
                </form>
              </div>
            ))
          )}
        </div>
      </section>

      {dialog?.type === "load" ? (
        <LoadDialog
          vehicleId={selectedVehicleId}
          vehicleName={selectedVehicleName}
          assignedRepName={assignedRepName}
          today={today}
          redirectTo={selectedVehicle}
          batches={loadBatches}
          defaultBatchId={dialog.batchId}
          onClose={() => setDialog(null)}
        />
      ) : null}

      {dialog?.type === "return" ? (
        <ReturnDialog
          vehicleId={selectedVehicleId}
          vehicleName={selectedVehicleName}
          today={today}
          redirectTo={selectedVehicle}
          row={dialog.row}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

function Modal({
  title,
  children,
  onClose
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-md border border-line bg-[#f7f4ee] p-4 shadow-xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <Button type="button" variant="secondary" className="h-9 w-9 px-0" onClick={onClose} aria-label="Close">x</Button>
        </div>
        {children}
      </div>
    </div>
  );
}

function LoadDialog({
  vehicleId,
  vehicleName,
  assignedRepName,
  today,
  redirectTo,
  batches,
  defaultBatchId,
  onClose
}: {
  vehicleId: string;
  vehicleName: string;
  assignedRepName?: string | null;
  today: string;
  redirectTo: string;
  batches: LoadBatchOption[];
  defaultBatchId?: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [selectedBatchId, setSelectedBatchId] = useState(defaultBatchId ?? "");
  const [scanMessage, setScanMessage] = useState("");
  const [state, formAction, pending] = useActionState(createVehicleLoadFormAction, {});

  const selectedBatch = batches.find((b) => b.id === selectedBatchId);
  const maxLoadable = selectedBatch
    ? Math.min(
        selectedBatch.warehouseBalance,
        selectedBatch.repRemaining !== undefined ? selectedBatch.repRemaining : selectedBatch.warehouseBalance
      )
    : undefined;

  useEffect(() => {
    setSelectedBatchId(defaultBatchId ?? "");
  }, [defaultBatchId]);

  useEffect(() => {
    if (!state.ok) return;
    router.refresh();
    onClose();
  }, [state.ok, router, onClose]);

  function selectScannedBatch(code: string) {
    const scanned = code.trim().toLowerCase();
    if (!scanned) return;

    const matches = batches.filter((batch) =>
      [batch.barcode, batch.itemCode].some((value) => value?.toLowerCase() === scanned)
    );

    if (matches.length === 1) {
      setSelectedBatchId(matches[0].id);
      setScanMessage(`${matches[0].productName} ${matches[0].measurement} selected.`);
      return;
    }

    if (matches.length > 1) {
      setSelectedBatchId(matches[0].id);
      setScanMessage(`${matches.length} batches found. Oldest expiry batch selected; confirm before saving.`);
      return;
    }

    setScanMessage("No warehouse batch found for this barcode or item code.");
  }

  return (
    <Modal title="Load vehicle" onClose={onClose}>
      <form action={formAction} className="grid gap-4">
        <input type="hidden" name="vehicleId" value={vehicleId} />
        <input type="hidden" name="redirectTo" value={redirectTo} />
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Vehicle">
            <Input value={vehicleName} readOnly />
          </Field>
          <Field label="Load date">
            <DatePickerInput name="loadDate" defaultValue={today} maxDate={today} required />
          </Field>
        </div>
        <BarcodeScanInput
          name="scan"
          submitOnEnter={false}
          submitOnScan={false}
          onCommit={selectScannedBatch}
        />
        {scanMessage ? <div className="rounded-md bg-[#e7e2d8] p-3 text-sm text-ink">{scanMessage}</div> : null}
        {batches.length === 0 ? (
          <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
            {assignedRepName
              ? `No available stock to load for ${assignedRepName}. Ensure products are allocated to this sales rep on the Sales Reps page and available in the warehouse.`
              : "No available warehouse stock to load."}
          </div>
        ) : null}
        <Field label="Batch">
          <Select name="batchId" value={selectedBatchId} onChange={(event) => setSelectedBatchId(event.target.value)} required>
            <option value="">Select batch</option>
            {batches.map((batch) => (
              <option key={batch.id} value={batch.id}>
                {batch.productName} {batch.measurement} - {batch.supplierName} - exp {batch.expiryLabel} - warehouse {batch.warehouseBalance}
                {batch.repRemaining !== undefined ? ` (${assignedRepName ? `${assignedRepName} Quota` : "Quota"}: ${batch.repRemaining})` : ""}
                {batch.barcode || batch.itemCode ? ` - ${batch.barcode ?? batch.itemCode}` : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Quantity to load">
          <Input name="quantityLoaded" type="number" min="1" max={maxLoadable} required />
          {selectedBatch ? (
            <div className="mt-1 text-xs text-muted">
              Available to load: <strong className="text-emerald-700 font-semibold">{maxLoadable} units</strong>
              {selectedBatch.repRemaining !== undefined ? (
                <span className="text-[11px] text-muted ml-1">
                  (Warehouse: {selectedBatch.warehouseBalance} | {assignedRepName ? `${assignedRepName}'s` : "Rep"} Quota Left: {selectedBatch.repRemaining})
                </span>
              ) : (
                <span className="text-[11px] text-muted ml-1">
                  (Warehouse balance: {selectedBatch.warehouseBalance})
                </span>
              )}
            </div>
          ) : null}
        </Field>
        {state.message ? (
          <div className={`rounded-md p-3 text-sm ${state.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
            {state.message}
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending || batches.length === 0}>Cancel</Button>
          <Button type="submit" disabled={pending || batches.length === 0}>{pending ? "Saving..." : "Save load"}</Button>
        </div>
      </form>
    </Modal>
  );
}

function ReturnDialog({
  vehicleId,
  vehicleName,
  today,
  redirectTo,
  row,
  onClose
}: {
  vehicleId: string;
  vehicleName: string;
  today: string;
  redirectTo: string;
  row: VehicleStockRow;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(createVehicleReturnFormAction, {});

  useEffect(() => {
    if (!state.ok) return;
    router.refresh();
    onClose();
  }, [state.ok, router, onClose]);

  return (
    <Modal title="Return to warehouse" onClose={onClose}>
      <form action={formAction} className="grid gap-4">
        <input type="hidden" name="vehicleId" value={vehicleId} />
        <input type="hidden" name="redirectTo" value={redirectTo} />
        <input type="hidden" name="batch-0" value={row.batchId} />
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Vehicle">
            <Input value={vehicleName} readOnly />
          </Field>
          <Field label="Return date">
            <DatePickerInput name="returnDate" defaultValue={today} required />
          </Field>
        </div>
        <div className="rounded-md border border-line bg-white p-3 text-sm">
          <div className="font-semibold">{row.productName} {row.measurement}</div>
          <div className="mt-1 text-muted">{row.supplierName} - exp {row.expiryLabel}</div>
          <div className="mt-2 font-medium tabular">Vehicle balance: {row.balance}</div>
        </div>
        <Field label="Return quantity">
          <Input name="quantity-0" type="number" min="1" max={row.balance} required />
        </Field>
        <Field label="Notes">
          <textarea
            name="notes"
            className="min-h-20 w-full rounded-md border border-line bg-white px-3 py-2 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
          />
        </Field>
        {state.message ? (
          <div className={`rounded-md p-3 text-sm ${state.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
            {state.message}
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save return"}</Button>
        </div>
      </form>
    </Modal>
  );
}
