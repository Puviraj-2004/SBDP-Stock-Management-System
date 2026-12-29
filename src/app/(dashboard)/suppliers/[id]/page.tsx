import { notFound } from "next/navigation";
import { ConfirmSubmitButton } from "@/components/ConfirmSubmitButton";
import { SupplierProductsView } from "@/components/SupplierProductsView";
import { deleteSupplierAction } from "@/lib/actions";
import { LinkButton, PageHeader } from "@/components/ui";
import { prisma } from "@/lib/db";
import { getCompanyStockByProductIds, getWarehouseBalancesByBatchIds } from "@/lib/stockLedger";

export default async function SupplierDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supplier = await prisma.supplier.findUnique({
    where: { id },
    include: {
      salesReps: {
        include: {
          vehicles: { select: { id: true } }
        },
        orderBy: { name: "asc" }
      },
      products: {
        include: {
          rep: {
            select: { id: true, name: true }
          },
          repStocks: {
            select: { repId: true, allocatedQuantity: true }
          },
          batches: {
            orderBy: [{ receivedDate: "desc" }, { createdAt: "desc" }]
          }
        },
        orderBy: { name: "asc" }
      }
    }
  });
  if (!supplier) notFound();

  const allRepVehicleIds = supplier.salesReps.flatMap((r) => r.vehicles.map((v) => v.id));
  const repIdByVehicleId = new Map<string, string>();
  for (const r of supplier.salesReps) {
    for (const v of r.vehicles) {
      repIdByVehicleId.set(v.id, r.id);
    }
  }

  const allBatchIds = supplier.products.flatMap((p) => p.batches.map((b) => b.id));
  const asOfAll = new Date(Date.UTC(9999, 11, 31));

  const [stockByProductId, warehouseBalanceByBatchId, ledgerRows] = await Promise.all([
    getCompanyStockByProductIds(supplier.products.map((product) => product.id), asOfAll),
    getWarehouseBalancesByBatchIds(allBatchIds, asOfAll),
    allRepVehicleIds.length > 0
      ? prisma.vehicleStockLedger.groupBy({
          by: ["vehicleId", "productId", "transactionType"],
          where: { vehicleId: { in: allRepVehicleIds } },
          _sum: { quantityChange: true }
        })
      : Promise.resolve([])
  ]);

  const repStockMetrics: Record<string, Record<string, { inVehicle: number; sold: number }>> = {};
  for (const row of ledgerRows) {
    const repId = repIdByVehicleId.get(row.vehicleId);
    if (!repId) continue;
    if (!repStockMetrics[repId]) repStockMetrics[repId] = {};
    if (!repStockMetrics[repId][row.productId]) {
      repStockMetrics[repId][row.productId] = { inVehicle: 0, sold: 0 };
    }
    const qtyChange = row._sum.quantityChange ?? 0;
    repStockMetrics[repId][row.productId].inVehicle += qtyChange;
    if (row.transactionType === "sale") {
      repStockMetrics[repId][row.productId].sold += Math.abs(qtyChange);
    }
  }

  const productRows = supplier.products.map((product) => {
    const companyStock = stockByProductId.get(product.id) ?? 0;
    const stock = product.batches.reduce(
      (sum, batch) => sum + (warehouseBalanceByBatchId.get(batch.id) ?? 0),
      0
    );
    const latestBatch = product.batches[0];
    const costPrice = latestBatch ? Number(latestBatch.costPrice) : null;
    const totalCostValue = costPrice !== null ? stock * costPrice : 0;

    return {
      id: product.id,
      name: product.name,
      measurement: product.measurement,
      barcode: product.barcode,
      itemCode: product.itemCode,
      sellingPrice: Number(product.sellingPrice),
      mrp: product.mrp !== null ? Number(product.mrp) : null,
      stock,
      companyStock,
      costPrice,
      totalCostValue,
      repId: product.repId,
      rep: product.rep,
      repStocks: product.repStocks,
      supplierId: product.supplierId
    };
  });

  return (
    <>
      <PageHeader
        title={supplier.name}
        description={supplier.contactInfo ?? "Supplier detail"}
        action={
          <div className="flex gap-2">
            <LinkButton href={`/suppliers/${supplier.id}/edit`} variant="secondary">Edit</LinkButton>
            {supplier.products.length === 0 ? (
              <form action={deleteSupplierAction}>
                <input type="hidden" name="id" value={supplier.id} />
                <ConfirmSubmitButton type="submit" message={`Delete ${supplier.name}?`}>Delete</ConfirmSubmitButton>
              </form>
            ) : null}
          </div>
        }
      />

      <SupplierProductsView
        supplier={{
          id: supplier.id,
          name: supplier.name,
          contactInfo: supplier.contactInfo
        }}
        salesReps={supplier.salesReps}
        products={productRows}
        repStockMetrics={repStockMetrics}
      />
    </>
  );
}
