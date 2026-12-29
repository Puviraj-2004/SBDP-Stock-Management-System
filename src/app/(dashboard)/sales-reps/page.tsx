import { type AcBillItem } from "@/components/RepAcBillsModal";
import { PageHeader } from "@/components/ui";
import { SalesRepDialog } from "@/components/SalesRepDialog";
import { SalesRepsTable } from "@/components/SalesRepsTable";
import { paymentCountsTowardBalance } from "@/lib/balance";
import { toDateInputValue } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { getCompanyStockByProductIds } from "@/lib/stockLedger";

export default async function SalesRepsPage() {
  const [reps, suppliers, products, unpaidInvoices] = await Promise.all([
    prisma.salesRep.findMany({
      include: {
        supplier: { select: { id: true, name: true } },
        products: { select: { id: true, name: true, measurement: true } },
        allocations: { select: { productId: true, allocatedQuantity: true } },
        vehicles: { select: { id: true, nameOrNumber: true } }
      },
      orderBy: [{ supplier: { name: "asc" } }, { name: "asc" }]
    }),
    prisma.supplier.findMany({
      select: { id: true, name: true },
      orderBy: { name: "asc" }
    }),
    prisma.product.findMany({
      select: {
        id: true,
        name: true,
        measurement: true,
        supplierId: true,
        barcode: true,
        itemCode: true
      },
      orderBy: { name: "asc" }
    }),
    prisma.invoice.findMany({
      where: {
        paidStatus: { in: ["unpaid", "partial"] },
        vehicleId: { not: null }
      },
      select: {
        id: true,
        vehicleId: true,
        invoiceDate: true,
        referenceNumber: true,
        totalAmount: true,
        paidStatus: true,
        shop: { select: { name: true } },
        vehicle: { select: { nameOrNumber: true } },
        allocations: {
          select: {
            amount: true,
            payment: { select: { method: true, chequeStatus: true } }
          }
        }
      },
      orderBy: { invoiceDate: "desc" }
    })
  ]);

  const allRepVehicleIds = reps.flatMap((r) => r.vehicles.map((v) => v.id));
  const repIdByVehicleId = new Map<string, string>();
  for (const r of reps) {
    for (const v of r.vehicles) {
      repIdByVehicleId.set(v.id, r.id);
    }
  }

  const asOfAll = new Date(Date.UTC(9999, 11, 31));
  const [stockByProductId, ledgerRows] = await Promise.all([
    getCompanyStockByProductIds(products.map((p: { id: string }) => p.id), asOfAll),
    allRepVehicleIds.length > 0
      ? prisma.vehicleStockLedger.groupBy({
          by: ["vehicleId", "productId", "transactionType"],
          where: { vehicleId: { in: allRepVehicleIds } },
          _sum: { quantityChange: true }
        })
      : Promise.resolve([])
  ]);

  const vehicleMetricsByRepId: Record<string, Record<string, { inVehicle: number; sold: number }>> = {};
  for (const row of ledgerRows) {
    const repId = repIdByVehicleId.get(row.vehicleId);
    if (!repId) continue;
    if (!vehicleMetricsByRepId[repId]) {
      vehicleMetricsByRepId[repId] = {};
    }
    if (!vehicleMetricsByRepId[repId][row.productId]) {
      vehicleMetricsByRepId[repId][row.productId] = { inVehicle: 0, sold: 0 };
    }
    const qtyChange = row._sum.quantityChange ?? 0;
    vehicleMetricsByRepId[repId][row.productId].inVehicle += qtyChange;
    if (row.transactionType === "sale") {
      vehicleMetricsByRepId[repId][row.productId].sold += Math.abs(qtyChange);
    }
  }

  const allAllocations = reps.flatMap((r) =>
    r.allocations.map((a) => ({
      repId: r.id,
      productId: a.productId,
      allocatedQuantity: a.allocatedQuantity,
      remainingQuantity: a.allocatedQuantity
    }))
  );

  const productsWithStock = products.map((p) => ({
    ...p,
    stock: stockByProductId.get(p.id) ?? 0
  }));

  // Map unpaid invoices to their respective sales reps via assigned vehicles
  const acBillsByRepId: Record<string, AcBillItem[]> = {};

  for (const inv of unpaidInvoices) {
    if (!inv.vehicleId) continue;
    const rep = reps.find((r) => r.vehicles?.some((v) => v.id === inv.vehicleId));
    if (!rep) continue;

    const paid = inv.allocations
      .filter((a) => paymentCountsTowardBalance(a.payment))
      .reduce((sum, a) => sum + Number(a.amount), 0);
    const balance = Math.max(0, Number(inv.totalAmount) - paid);

    const billItem: AcBillItem = {
      id: inv.id,
      invoiceDate: toDateInputValue(inv.invoiceDate),
      referenceNumber: inv.referenceNumber,
      shopName: inv.shop.name,
      vehicleName: inv.vehicle?.nameOrNumber ?? null,
      totalAmount: Number(inv.totalAmount),
      paidAmount: paid,
      balanceAmount: balance,
      paidStatus: inv.paidStatus as "unpaid" | "partial" | "paid"
    };

    if (!acBillsByRepId[rep.id]) {
      acBillsByRepId[rep.id] = [];
    }
    acBillsByRepId[rep.id].push(billItem);
  }

  return (
    <>
      <PageHeader
        title="Sales Representatives"
        description="Manage supplier sales reps, assigned vehicles, product stocks, and pending A/C bills."
        action={<SalesRepDialog suppliers={suppliers} />}
      />
      <SalesRepsTable
        reps={reps}
        suppliers={suppliers}
        allProducts={productsWithStock}
        allAllocations={allAllocations}
        acBillsByRepId={acBillsByRepId}
        vehicleMetricsByRepId={vehicleMetricsByRepId}
      />
    </>
  );
}
