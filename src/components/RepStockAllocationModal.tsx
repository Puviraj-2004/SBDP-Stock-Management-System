"use client";

import { useMemo, useState, useTransition } from "react";
import { Check, Edit2, Info, Package, Plus, Search, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button, Input, Table } from "@/components/ui";
import { allocateRepProductStockAction, deleteRepProductStockAction } from "@/lib/actions";

type ProductWithStock = {
  id: string;
  name: string;
  measurement: string;
  supplierId: string;
  barcode: string | null;
  itemCode: string | null;
  stock: number;
};

type RepStockAllocation = {
  productId: string;
  allocatedQuantity: number;
};

export function RepStockAllocationModal({
  rep,
  supplierName,
  products,
  allocations,
  allAllocations = [],
  repStockMetrics = {},
  trigger
}: {
  rep: { id: string; name: string; supplierId: string };
  supplierName: string;
  products: ProductWithStock[];
  allocations: RepStockAllocation[];
  allAllocations?: { repId: string; productId: string; allocatedQuantity: number }[];
  repStockMetrics?: Record<string, { inVehicle: number; sold: number }>;
  trigger?: React.ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [quantityInput, setQuantityInput] = useState<string>("");
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState("");

  const allocationByProductId = useMemo(() => {
    return new Map(allocations.map((a) => [a.productId, a.allocatedQuantity]));
  }, [allocations]);

  // Group all other reps allocations by productId
  const otherAllocationsByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const alloc of allAllocations) {
      if (alloc.repId !== rep.id) {
        map.set(alloc.productId, (map.get(alloc.productId) ?? 0) + alloc.allocatedQuantity);
      }
    }
    return map;
  }, [allAllocations, rep.id]);

  // Filter products for this supplier
  const supplierProducts = useMemo(() => {
    return products.filter((p) => p.supplierId === rep.supplierId);
  }, [products, rep.supplierId]);

  const filteredProducts = useMemo(() => {
    if (!search.trim()) return supplierProducts;
    const q = search.toLowerCase().trim();
    return supplierProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.measurement.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.itemCode && p.itemCode.toLowerCase().includes(q))
    );
  }, [supplierProducts, search]);

  const handleStartAssign = (product: ProductWithStock, maxAvailable: number, remainingWarehouse: number) => {
    const currentAllocated = allocationByProductId.get(product.id) ?? 0;
    setEditingProductId(product.id);
    setQuantityInput(currentAllocated > 0 ? String(currentAllocated) : String(remainingWarehouse));
    setError("");
  };

  const handleSaveAllocation = (productId: string, maxAvailable: number) => {
    const qty = parseInt(quantityInput, 10);
    if (isNaN(qty) || qty < 0) {
      setError("Please enter a valid non-negative number.");
      return;
    }

    if (qty > maxAvailable) {
      setError(`Cannot allocate ${qty} units. Maximum available to assign is ${maxAvailable} units.`);
      return;
    }

    startTransition(async () => {
      try {
        const formData = new FormData();
        formData.set("repId", rep.id);
        formData.set("productId", productId);
        formData.set("quantity", String(qty));
        await allocateRepProductStockAction(formData);
        setEditingProductId(null);
        setError("");
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save allocation.");
      }
    });
  };

  const handleDeleteAllocation = (productId: string) => {
    startTransition(async () => {
      try {
        const formData = new FormData();
        formData.set("repId", rep.id);
        formData.set("productId", productId);
        await deleteRepProductStockAction(formData);
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to remove allocation.");
      }
    });
  };

  return (
    <>
      {trigger ? (
        <span onClick={() => setOpen(true)} className="inline-flex cursor-pointer">
          {trigger}
        </span>
      ) : (
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
          <Package size={15} />
          Assign Products
        </Button>
      )}

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-lg border border-line bg-white p-5 shadow-2xl">
            {/* Modal Header */}
            <div className="mb-4 flex items-center justify-between gap-3 border-b border-line pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-md bg-emerald-50 text-emerald-800">
                    <Package size={18} />
                  </div>
                  <h2 className="text-lg font-semibold text-ink">
                    Assign Products & Stock: <span className="text-emerald-800">{rep.name}</span>
                  </h2>
                </div>
                <p className="mt-1 text-xs text-muted">
                  Supplier: <strong>{supplierName}</strong> — Stock is split logically among reps. Total allocated cannot exceed warehouse stock.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                className="h-8 w-8 px-0"
                onClick={() => setOpen(false)}
                aria-label="Close"
              >
                <X size={15} />
              </Button>
            </div>

            {/* Information Banner */}
            <div className="mb-4 flex items-center gap-2 rounded-md bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700">
              <Info size={15} className="shrink-0 text-slate-500" />
              <span>
                <strong>Remaining in Warehouse</strong> shows balance unassigned stock in the warehouse. Rep allocations are logical splits and total allocated cannot exceed warehouse stock.
              </span>
            </div>

            {/* Search Box */}
            <div className="mb-4 relative">
              <Search className="absolute left-3 top-2.5 text-muted" size={15} />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search products by name, measurement, barcode..."
                className="pl-9 text-xs"
              />
              {search ? (
                <button
                  onClick={() => setSearch("")}
                  className="absolute right-3 top-2.5 text-muted hover:text-ink"
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>

            {error ? (
              <div className="mb-3 rounded-md bg-red-50 p-2.5 text-xs text-red-700">{error}</div>
            ) : null}

            {/* Products Table */}
            <div className="rounded-md border border-line bg-white">
              <Table headers={["Product", "Measurement", "Warehouse Stock", "Other Reps", "Assigned to Rep", "In Vehicle", "Sold", "Rep Balance", "Remaining in Warehouse", "Actions"]}>
                {filteredProducts.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-xs text-muted">
                      No products found for this supplier.
                    </td>
                  </tr>
                ) : (
                  filteredProducts.map((product) => {
                    const thisRepAllocated = allocationByProductId.get(product.id) ?? 0;
                    const isAssigned = thisRepAllocated > 0;
                    const isEditing = editingProductId === product.id;

                    const otherRepsAllocated = otherAllocationsByProductId.get(product.id) ?? 0;
                    const maxAvailableForThisRep = Math.max(0, product.stock - otherRepsAllocated);
                    const metrics = repStockMetrics[product.id];
                    const inVehicle = Math.max(0, metrics?.inVehicle ?? 0);
                    const sold = metrics?.sold ?? 0;
                    const remainingQuota = Math.max(0, thisRepAllocated - sold);

                    // Live remaining warehouse stock calculation
                    const currentInputNumber = parseInt(quantityInput, 10);
                    const activeQuantityForThisRep = isEditing
                      ? isNaN(currentInputNumber) || currentInputNumber < 0
                        ? 0
                        : currentInputNumber
                      : thisRepAllocated;
                    const liveRemainingInWarehouse = Math.max(
                      0,
                      product.stock - otherRepsAllocated - activeQuantityForThisRep
                    );

                    return (
                      <tr key={product.id} className="hover:bg-slate-50/50">
                        <td className="px-3 py-2 font-medium text-ink">{product.name}</td>
                        <td className="px-3 py-2 text-muted text-xs">{product.measurement}</td>
                        
                        {/* WAREHOUSE TOTAL STOCK */}
                        <td className="px-3 py-2 tabular font-semibold text-ink">
                          {product.stock.toLocaleString()} units
                        </td>

                        {/* OTHER REPS ALLOCATED */}
                        <td className="px-3 py-2 tabular text-xs">
                          {otherRepsAllocated > 0 ? (
                            <span className="font-medium text-slate-700">
                              {otherRepsAllocated.toLocaleString()} units
                            </span>
                          ) : (
                            <span className="text-muted">-</span>
                          )}
                        </td>

                        {/* ASSIGNED TO THIS REP */}
                        <td className="px-3 py-2 tabular">
                          {isEditing ? (
                            <div className="flex flex-col gap-1 py-0.5">
                              <div className="flex items-center gap-1.5">
                                <Input
                                  type="number"
                                  min="0"
                                  max={maxAvailableForThisRep}
                                  value={quantityInput}
                                  onChange={(e) => setQuantityInput(e.target.value)}
                                  className="h-8 w-28 rounded-md border-emerald-400 bg-emerald-50/20 px-2.5 text-sm font-semibold text-ink focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                                  autoFocus
                                />
                                <span className="text-xs text-muted">units</span>
                              </div>
                              <span className="text-[11px] text-muted">
                                Max: <strong className="text-emerald-800">{maxAvailableForThisRep.toLocaleString()}</strong> units
                              </span>
                            </div>
                          ) : isAssigned ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800 border border-emerald-200">
                              {thisRepAllocated.toLocaleString()} units
                            </span>
                          ) : (
                            <span className="text-xs text-muted">-</span>
                          )}
                        </td>

                        {/* IN VEHICLE */}
                        <td className="px-3 py-2 tabular text-xs">
                          {inVehicle > 0 ? (
                            <span className="inline-flex items-center rounded-md bg-blue-50 px-2 py-0.5 font-semibold text-blue-800 border border-blue-200">
                              {inVehicle.toLocaleString()} units
                            </span>
                          ) : (
                            <span className="text-muted">-</span>
                          )}
                        </td>

                        {/* SOLD */}
                        <td className="px-3 py-2 tabular text-xs">
                          {sold > 0 ? (
                            <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-800">
                              {sold.toLocaleString()} units
                            </span>
                          ) : (
                            <span className="text-muted">-</span>
                          )}
                        </td>

                        {/* REP BALANCE */}
                        <td className="px-3 py-2 tabular text-xs">
                          {isAssigned ? (
                            <span className="inline-flex items-center rounded-md bg-teal-50 px-2 py-0.5 font-semibold text-teal-800 border border-teal-200">
                              {remainingQuota.toLocaleString()} units
                            </span>
                          ) : (
                            <span className="text-muted">-</span>
                          )}
                        </td>

                        {/* REMAINING UNASSIGNED IN WAREHOUSE */}
                        <td className="px-3 py-2 tabular text-xs font-semibold">
                          <span
                            className={
                              liveRemainingInWarehouse > 0
                                ? "text-amber-800 font-bold"
                                : "text-slate-400 font-normal"
                            }
                          >
                            {liveRemainingInWarehouse.toLocaleString()} units
                          </span>
                        </td>

                        {/* ACTIONS */}
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            {isEditing ? (
                              <>
                                <Button
                                  type="button"
                                  className="h-8 px-2.5 text-xs bg-emerald-700 hover:bg-emerald-800 text-white font-medium shadow-sm"
                                  disabled={isPending}
                                  onClick={() => handleSaveAllocation(product.id, maxAvailableForThisRep)}
                                >
                                  <Check size={13} className="mr-1" /> Save
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  className="h-8 px-2.5 text-xs border border-line hover:bg-slate-100"
                                  onClick={() => {
                                    setEditingProductId(null);
                                    setError("");
                                  }}
                                >
                                  Cancel
                                </Button>
                              </>
                            ) : isAssigned ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleStartAssign(product, maxAvailableForThisRep, liveRemainingInWarehouse)}
                                  className="inline-flex h-7 items-center gap-1 rounded border border-line bg-white px-2 text-xs text-ink hover:bg-slate-50 transition"
                                  title="Edit allocated quantity"
                                >
                                  <Edit2 size={12} /> Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteAllocation(product.id)}
                                  disabled={isPending}
                                  className="inline-flex h-7 items-center gap-1 rounded border border-red-200 bg-white px-2 text-xs text-red-700 hover:bg-red-50 transition"
                                  title="Remove allocation"
                                >
                                  <Trash2 size={12} /> Remove
                                </button>
                              </>
                            ) : !isEditing && !isAssigned ? (
                              maxAvailableForThisRep > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => handleStartAssign(product, maxAvailableForThisRep, liveRemainingInWarehouse)}
                                  className="inline-flex h-7 items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 transition"
                                >
                                  <Plus size={12} /> Assign
                                </button>
                              ) : (
                                <span className="text-[11px] text-muted italic">
                                  No stock available
                                </span>
                              )
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </Table>
            </div>

            <div className="mt-4 flex justify-end">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
