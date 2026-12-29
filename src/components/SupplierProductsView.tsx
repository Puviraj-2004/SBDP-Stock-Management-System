"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Banknote, Boxes, Package, Search, UserCheck, Users, Warehouse, X } from "lucide-react";
import { SalesRepDialog } from "@/components/SalesRepDialog";
import { Input, Panel, Table } from "@/components/ui";
import { money } from "@/lib/dates";

type SalesRepInfo = {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  supplierId: string;
};

type ProductRowItem = {
  id: string;
  name: string;
  measurement: string;
  barcode: string | null;
  itemCode: string | null;
  sellingPrice: number | string;
  mrp: number | string | null;
  stock: number;
  companyStock?: number;
  costPrice: number | null;
  totalCostValue: number;
  repId: string | null;
  rep: { id: string; name: string } | null;
  repStocks?: { repId: string; allocatedQuantity: number }[];
  supplierId: string;
};

type SupplierInfo = {
  id: string;
  name: string;
  contactInfo: string | null;
};

export function SupplierProductsView({
  supplier,
  salesReps,
  products,
  repStockMetrics = {}
}: {
  supplier: SupplierInfo;
  salesReps: SalesRepInfo[];
  products: ProductRowItem[];
  repStockMetrics?: Record<string, Record<string, { inVehicle: number; sold: number }>>;
}) {
  const [selectedRepFilter, setSelectedRepFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  function getRepBalance(repId: string, productId: string, allocatedQuantity: number) {
    const inVehicle = Math.max(0, repStockMetrics[repId]?.[productId]?.inVehicle ?? 0);
    return Math.max(0, allocatedQuantity - inVehicle);
  }

  // Filter products by selected rep and search term
  const filteredProducts = useMemo(() => {
    return products
      .map((p) => {
        const companyTotal = p.companyStock ?? p.stock;
        const totalAllocatedToReps =
          p.repStocks?.reduce((sum, rs) => sum + rs.allocatedQuantity, 0) ?? 0;
        const unassignedWarehouseStock = Math.max(0, companyTotal - totalAllocatedToReps);

        let displayStock = p.stock;
        let isMatchedToFilter = false;

        if (selectedRepFilter === "all") {
          displayStock = p.stock;
          isMatchedToFilter = true;
        } else if (selectedRepFilter === "unassigned") {
          displayStock = unassignedWarehouseStock;
          isMatchedToFilter = displayStock > 0;
        } else {
          // Specific rep selected
          const allocation = p.repStocks?.find((rs) => rs.repId === selectedRepFilter);
          displayStock = allocation ? getRepBalance(selectedRepFilter, p.id, allocation.allocatedQuantity) : 0;
          isMatchedToFilter = Boolean(allocation && allocation.allocatedQuantity > 0);
        }

        const displayCostValue = p.costPrice !== null ? displayStock * p.costPrice : 0;

        return {
          ...p,
          displayStock,
          displayCostValue,
          unassignedWarehouseStock,
          totalAllocatedToReps,
          isMatchedToFilter
        };
      })
      .filter((p) => {
        if (!p.isMatchedToFilter) return false;

        // Search filter
        if (!search.trim()) return true;
        const q = search.toLowerCase().trim();
        return (
          p.name.toLowerCase().includes(q) ||
          p.measurement.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q)) ||
          (p.itemCode && p.itemCode.toLowerCase().includes(q))
        );
      });
  }, [products, selectedRepFilter, search]);

  // Aggregate stats based on the active filtered view
  const activeStockUnits = useMemo(
    () => filteredProducts.reduce((sum, p) => sum + p.displayStock, 0),
    [filteredProducts]
  );
  const activeStockCostValue = useMemo(
    () => filteredProducts.reduce((sum, p) => sum + p.displayCostValue, 0),
    [filteredProducts]
  );

  // Overall totals across ALL products for this supplier
  const totalAllUnits = useMemo(
    () => products.reduce((sum, p) => sum + p.stock, 0),
    [products]
  );
  const totalCompanyUnits = useMemo(
    () => products.reduce((sum, p) => sum + (p.companyStock ?? p.stock), 0),
    [products]
  );
  const totalInVehiclesUnits = Math.max(0, totalCompanyUnits - totalAllUnits);
  const totalAllCostValue = useMemo(
    () => products.reduce((sum, p) => sum + p.totalCostValue, 0),
    [products]
  );

  // Total allocated across all reps for all products
  const totalAllocatedAllUnits = useMemo(() => {
    return products.reduce((sum, p) => {
      const allocated =
        p.repStocks?.reduce((s, rs) => s + rs.allocatedQuantity, 0) ?? 0;
      return sum + allocated;
    }, 0);
  }, [products]);

  // Total unassigned warehouse balance
  const totalUnassignedUnits = Math.max(0, totalCompanyUnits - totalAllocatedAllUnits);

  // Number of products with unassigned stock
  const unassignedProductsCount = useMemo(() => {
    return products.filter((p) => {
      const companyTotal = p.companyStock ?? p.stock;
      const allocated =
        p.repStocks?.reduce((sum, rs) => sum + rs.allocatedQuantity, 0) ?? 0;
      return companyTotal - allocated > 0;
    }).length;
  }, [products]);

  // Selected Rep details if a specific rep is selected
  const activeRep = useMemo(
    () => salesReps.find((r) => r.id === selectedRepFilter),
    [salesReps, selectedRepFilter]
  );
  const isRepFilterView = selectedRepFilter !== "all" && selectedRepFilter !== "unassigned";

  return (
    <div className="grid gap-5">
      {/* Top Summary Cards */}
      <div className="grid gap-3 sm:grid-cols-3">
        {/* Total Stock in Hand */}
        <Panel>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium text-muted">
                {selectedRepFilter === "all"
                  ? "Total Warehouse Stock"
                  : selectedRepFilter === "unassigned"
                  ? "Unassigned Stock in Hand"
                  : `${activeRep?.name ?? "Rep"} Warehouse Stock`}
              </h2>
              <div className="mt-2 text-2xl font-semibold tabular text-ink">
                {activeStockUnits.toLocaleString()} units
              </div>
              <div className="mt-1 text-xs text-muted">
                {selectedRepFilter === "all" ? (
                  <>
                    In Vehicles: {totalInVehiclesUnits.toLocaleString()} | Company Total: {totalCompanyUnits.toLocaleString()}
                  </>
                ) : selectedRepFilter === "unassigned" ? (
                  <>Across {filteredProducts.length} products (out of {totalCompanyUnits.toLocaleString()} total)</>
                ) : (
                  <>Warehouse balance for {activeRep?.name} (out of {totalAllUnits.toLocaleString()} in warehouse)</>
                )}
              </div>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-[#eeebe4] text-accent">
              {selectedRepFilter === "unassigned" ? <Warehouse size={18} /> : <Boxes size={18} />}
            </div>
          </div>
        </Panel>

        {/* Total Stock Value */}
        <Panel>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium text-muted">
                {selectedRepFilter === "all"
                  ? "Total Stock Value (Cost)"
                  : selectedRepFilter === "unassigned"
                  ? "Unassigned Stock Value"
                  : `${activeRep?.name ?? "Rep"} Stock Value`}
              </h2>
              <div className="mt-2 text-2xl font-semibold tabular text-accent">
                {money(activeStockCostValue)}
              </div>
              <div className="mt-1 text-xs text-muted">
                {selectedRepFilter === "all" ? (
                  <>Total supplier purchase value in warehouse</>
                ) : (
                  <>Purchase cost value for this view</>
                )}
              </div>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-[#eeebe4] text-accent">
              <Banknote size={18} />
            </div>
          </div>
        </Panel>

        {/* Sales Representatives Card */}
        <Panel>
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-muted">Sales Reps</h2>
                <SalesRepDialog
                  suppliers={[{ id: supplier.id, name: supplier.name }]}
                  defaultSupplierId={supplier.id}
                  trigger={
                    <button
                      type="button"
                      className="text-xs font-semibold text-emerald-800 hover:underline"
                    >
                      + Add Rep
                    </button>
                  }
                />
              </div>
              <div className="mt-2 text-2xl font-semibold tabular text-ink">
                {salesReps.length} {salesReps.length === 1 ? "Rep" : "Reps"}
              </div>
              <div className="mt-1 text-xs text-muted truncate">
                {salesReps.length === 0 ? (
                  "No reps assigned yet"
                ) : (
                  salesReps.map((r) => r.name).join(", ")
                )}
              </div>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-emerald-50 text-emerald-800">
              <UserCheck size={18} />
            </div>
          </div>
        </Panel>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-white p-3 shadow-sm">
        {/* Left: Rep Filter Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-muted">Filter by Rep:</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedRepFilter("all")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                selectedRepFilter === "all"
                  ? "bg-accent text-white shadow-sm"
                  : "border border-line bg-white text-ink hover:bg-slate-50"
              }`}
            >
              All Products ({products.length})
            </button>

            {salesReps.map((rep) => {
              const repProductCount = products.filter((p) =>
                p.repStocks?.some((rs) => rs.repId === rep.id && rs.allocatedQuantity > 0)
              ).length;
              const isSelected = selectedRepFilter === rep.id;
              return (
                <button
                  key={rep.id}
                  type="button"
                  onClick={() => setSelectedRepFilter(rep.id)}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    isSelected
                      ? "bg-emerald-700 text-white shadow-sm"
                      : "border border-line bg-white text-ink hover:bg-slate-50"
                  }`}
                >
                  <UserCheck size={13} />
                  <span>{rep.name}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                      isSelected ? "bg-white/25 text-white" : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {repProductCount}
                  </span>
                </button>
              );
            })}

            {unassignedProductsCount > 0 ? (
              <button
                type="button"
                onClick={() => setSelectedRepFilter("unassigned")}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                  selectedRepFilter === "unassigned"
                    ? "bg-amber-700 text-white shadow-sm"
                    : "border border-dashed border-amber-300 bg-amber-50/50 text-amber-900 hover:bg-amber-100/50"
                }`}
              >
                <Boxes size={13} />
                <span>Unassigned Stock ({unassignedProductsCount})</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Right: Search Box */}
        <div className="relative min-w-[220px] flex-1 sm:flex-initial">
          <Search className="absolute left-2.5 top-2.5 text-muted" size={14} />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search products, barcode, measurement..."
            className="h-9 pl-8 text-xs"
          />
          {search ? (
            <button
              onClick={() => setSearch("")}
              className="absolute right-2.5 top-2.5 text-muted hover:text-ink"
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          ) : null}
        </div>
      </div>

      {/* Rep Breakdown Alert Banner (When a specific rep is selected) */}
      {selectedRepFilter !== "all" && activeRep ? (
        <div className="flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-950">
          <div className="flex items-center gap-2">
            <UserCheck size={16} className="text-emerald-700" />
            <span>
              Showing products allocated to <strong>{activeRep.name}</strong>
              {activeRep.phone ? ` (${activeRep.phone})` : ""} — Warehouse Stock:{" "}
              <strong>{activeStockUnits.toLocaleString()} units</strong> (
              <strong>{money(activeStockCostValue)}</strong>)
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedRepFilter("all")}
            className="text-xs font-semibold text-emerald-800 underline hover:text-emerald-950"
          >
            Show All
          </button>
        </div>
      ) : null}

      {/* Unassigned Breakdown Alert Banner */}
      {selectedRepFilter === "unassigned" ? (
        <div className="flex items-center justify-between rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <Boxes size={16} className="text-amber-700" />
            <span>
              Showing <strong>unassigned stock</strong> (not allocated to any sales rep) — Total:{" "}
              <strong>{activeStockUnits.toLocaleString()} units</strong> (
              <strong>{money(activeStockCostValue)}</strong>)
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedRepFilter("all")}
            className="text-xs font-semibold text-amber-800 underline hover:text-amber-950"
          >
            Show All
          </button>
        </div>
      ) : null}

      {/* Products Table with REP Allocations column */}
      <Table
        headers={
          isRepFilterView
            ? [
                "Product",
                "Rep Stock (Warehouse)",
                "Measurement",
                "Cost price",
                "Stock",
                "Total value"
              ]
            : [
                "Product",
                "Rep Stock (Warehouse)",
                "Measurement",
                "Barcode",
                "Cost price",
                "Selling",
                "MRP",
                "Stock",
                "Total value"
              ]
        }
      >
        {filteredProducts.length === 0 ? (
          <tr>
            <td colSpan={isRepFilterView ? 6 : 9} className="py-8 text-center text-sm text-muted">
              No products found matching your filter.
            </td>
          </tr>
        ) : (
          filteredProducts.map((product) => {
            const activeAllocations = product.repStocks?.filter((rs) => rs.allocatedQuantity > 0) ?? [];
            const remainingWarehouse = product.unassignedWarehouseStock;

            return (
              <tr key={product.id} className="hover:bg-slate-50/50">
                <td className="px-3 py-2 font-medium">
                  <Link
                    href={`/products/${product.id}`}
                    className="text-ink hover:underline hover:text-accent"
                  >
                    {product.name}
                  </Link>
                </td>

                {/* REP ALLOCATIONS COLUMN */}
                <td className="px-3 py-2">
                  {selectedRepFilter === "all" ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeAllocations.length > 0 ? (
                        activeAllocations.map((rs) => {
                          const rName = salesReps.find((r) => r.id === rs.repId)?.name ?? "Rep";
                          const repInVeh = Math.max(0, repStockMetrics[rs.repId]?.[product.id]?.inVehicle ?? 0);
                          const repWarehouseBal = Math.max(0, rs.allocatedQuantity - repInVeh);
                          return (
                            <span
                              key={rs.repId}
                              className="inline-flex items-center rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 border border-emerald-200"
                            >
                              {rName}: {repWarehouseBal.toLocaleString()}
                            </span>
                          );
                        })
                      ) : (
                        <span className="text-xs text-muted">-</span>
                      )}
                    </div>
                  ) : selectedRepFilter === "unassigned" ? (
                    <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900 border border-amber-200">
                      Unassigned Stock: {product.displayStock.toLocaleString()}
                    </span>
                  ) : (
                    <div className="flex flex-col gap-0.5">
                      <span className="inline-flex items-center rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800 border border-emerald-200 w-fit">
                        {activeRep?.name}: {product.displayStock.toLocaleString()} units
                      </span>
                      {(repStockMetrics[selectedRepFilter]?.[product.id]?.sold ?? 0) > 0 ||
                      (repStockMetrics[selectedRepFilter]?.[product.id]?.inVehicle ?? 0) > 0 ? (
                        <span className="text-[11px] text-muted">
                          Assigned: {(product.repStocks?.find((rs) => rs.repId === selectedRepFilter)?.allocatedQuantity ?? 0).toLocaleString()} • Sold: {(repStockMetrics[selectedRepFilter]?.[product.id]?.sold ?? 0).toLocaleString()} • Vehicle: {Math.max(0, repStockMetrics[selectedRepFilter]?.[product.id]?.inVehicle ?? 0).toLocaleString()}
                        </span>
                      ) : null}
                    </div>
                  )}
                </td>

                <td className="px-3 py-2">{product.measurement}</td>
                {!isRepFilterView ? (
                  <td className="px-3 py-2 tabular">{product.barcode ?? "-"}</td>
                ) : null}
                <td className="px-3 py-2 tabular">
                  {product.costPrice !== null ? money(product.costPrice) : "-"}
                </td>
                {!isRepFilterView ? (
                  <>
                    <td className="px-3 py-2 tabular">{money(product.sellingPrice)}</td>
                    <td className="px-3 py-2 tabular">
                      {product.mrp ? money(product.mrp) : "-"}
                    </td>
                  </>
                ) : null}
                <td className="px-3 py-2 tabular font-semibold">{product.displayStock.toLocaleString()}</td>
                <td className="px-3 py-2 tabular font-semibold text-accent">
                  {money(product.displayCostValue)}
                </td>
              </tr>
            );
          })
        )}
      </Table>
    </div>
  );
}
