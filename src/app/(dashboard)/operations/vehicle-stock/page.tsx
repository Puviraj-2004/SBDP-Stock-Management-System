import { VehicleStockWorkPage } from "@/components/VehicleStockWorkPage";
import { PageHeader } from "@/components/ui";
import { prisma } from "@/lib/db";
import { displayDate, startOfToday, toDateInputValue } from "@/lib/dates";
import { getVehicleStockRows, getWarehouseBalancesByBatchIds } from "@/lib/stockLedger";

const allPostedMovementsDate = new Date(Date.UTC(9999, 11, 31));

export default async function VehicleStockPage({
  searchParams
}: {
  searchParams: Promise<{ vehicleId?: string }>;
}) {
  const [{ vehicleId }, vehicles] = await Promise.all([
    searchParams,
    prisma.vehicle.findMany({
      include: {
        rep: {
          select: {
            id: true,
            name: true,
            supplier: { select: { name: true } }
          }
        }
      },
      orderBy: { nameOrNumber: "asc" }
    })
  ]);
  const selectedVehicleId = vehicleId || vehicles[0]?.id || "";
  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === selectedVehicleId);
  const repId = selectedVehicle?.repId;

  const [rows, batches, recentLoads, recentReturns, repAllocations] = await Promise.all([
    selectedVehicleId ? getVehicleStockRows(selectedVehicleId, allPostedMovementsDate) : [],
    prisma.productBatch.findMany({
      include: { product: { include: { supplier: true } } },
      orderBy: [{ product: { name: "asc" } }, { expiryDate: "asc" }]
    }),
    selectedVehicleId
      ? prisma.vehicleLoad.findMany({
          where: { vehicleId: selectedVehicleId },
          include: {
            items: {
              include: { batch: { include: { product: true } } },
              orderBy: { id: "asc" }
            }
          },
          orderBy: [{ loadDate: "desc" }, { createdAt: "desc" }],
          take: 8
        })
      : [],
    selectedVehicleId
      ? prisma.vehicleReturn.findMany({
          where: { vehicleId: selectedVehicleId },
          include: {
            items: {
              include: { batch: { include: { product: true } } },
              orderBy: { id: "asc" }
            }
          },
          orderBy: [{ returnDate: "desc" }, { createdAt: "desc" }],
          take: 8
        })
      : [],
    repId
      ? prisma.repProductStock.findMany({
          where: { repId },
          select: { productId: true, allocatedQuantity: true }
        })
      : []
  ]);

  const warehouseBalances = await getWarehouseBalancesByBatchIds(batches.map((batch) => batch.id), allPostedMovementsDate);

  // Calculate current vehicle stock per product
  const vehicleProductBalanceMap = new Map<string, number>();
  for (const row of rows) {
    vehicleProductBalanceMap.set(
      row.productId,
      (vehicleProductBalanceMap.get(row.productId) ?? 0) + row.balance
    );
  }

  const repAllocationMap = new Map(repAllocations.map((a) => [a.productId, a.allocatedQuantity]));

  // If vehicle has an assigned sales rep, filter to only the products allocated to that rep
  const availableBatches = batches.filter((batch) => {
    const warehouseQty = warehouseBalances.get(batch.id) ?? 0;
    if (warehouseQty <= 0) return false;

    if (repId) {
      if (!repAllocationMap.has(batch.productId)) return false;
      const allocated = repAllocationMap.get(batch.productId) ?? 0;
      const alreadyInVehicle = vehicleProductBalanceMap.get(batch.productId) ?? 0;
      const remainingQuota = Math.max(0, allocated - alreadyInVehicle);
      return remainingQuota > 0;
    }

    return true;
  });

  return (
    <>
      <PageHeader
        title="Vehicle stock"
        description="Select a vehicle, load stock, return stock, and review recent loads."
      />
      <VehicleStockWorkPage
        vehicles={vehicles}
        selectedVehicleId={selectedVehicleId}
        selectedVehicleName={selectedVehicle?.nameOrNumber ?? ""}
        assignedRepName={selectedVehicle?.rep?.name ?? null}
        today={toDateInputValue(startOfToday())}
        stockRows={rows.map((row) => ({
          batchId: row.batchId,
          productName: row.productName,
          measurement: row.measurement,
          supplierName: row.supplierName,
          barcode: row.barcode,
          itemCode: row.itemCode,
          expiryLabel: displayDate(row.expiryDate),
          balance: row.balance
        }))}
        loadBatches={availableBatches.map((batch) => {
          const warehouseQty = warehouseBalances.get(batch.id) ?? 0;
          const allocated = repAllocationMap.get(batch.productId);
          const alreadyInVehicle = vehicleProductBalanceMap.get(batch.productId) ?? 0;
          const repRemaining = allocated !== undefined ? Math.max(0, allocated - alreadyInVehicle) : undefined;

          return {
            id: batch.id,
            productId: batch.productId,
            productName: batch.product.name,
            measurement: batch.product.measurement,
            supplierName: batch.product.supplier.name,
            barcode: batch.product.barcode,
            itemCode: batch.product.itemCode,
            expiryLabel: displayDate(batch.expiryDate),
            warehouseBalance: warehouseQty,
            repQuota: allocated,
            repRemaining
          };
        })}
        recentLoads={recentLoads.map((load) => ({
          id: load.id,
          dateLabel: displayDate(load.loadDate),
          batchId: load.items[0]?.batchId,
          summary: load.items
            .map((item) => `${item.batch.product.name} ${item.batch.product.measurement} - ${item.quantityLoaded} units`)
            .join(" / ")
        }))}
        recentReturns={recentReturns.map((vehicleReturn) => ({
          id: vehicleReturn.id,
          dateLabel: displayDate(vehicleReturn.returnDate),
          notes: vehicleReturn.notes,
          summary: vehicleReturn.items
            .map((item) => `${item.batch.product.name} ${item.batch.product.measurement} - ${item.quantityReturned} units`)
            .join(" / ")
        }))}
      />
    </>
  );
}
