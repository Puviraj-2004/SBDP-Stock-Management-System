"use server";

import { Prisma, PaymentMethod } from "@prisma/client";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { login, logout } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { refreshInvoicePaidStatus, getInvoicePaidAmount, paymentCountsTowardBalance } from "@/lib/balance";
import { dateInputToDate, displayDate, startOfToday } from "@/lib/dates";
import { getCompanyStockByProductIds, getVehicleStockRows } from "@/lib/stockLedger";
import {
  batchSchema,
  invoiceSchema,
  openingInvoiceSchema,
  paymentSchema,
  productSchema,
  salesRepSchema,
  shopSchema,
  supplierSchema,
  vehicleLoadSchema,
  vehicleReturnSchema,
  vehicleSchema
} from "@/lib/validations";

type ActionState = { ok?: boolean; message?: string };

function getActionErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message;
  return fallback;
}

function isRedirectError(error: unknown) {
  const digest = typeof error === "object" && error !== null && "digest" in error
    ? String((error as { digest?: unknown }).digest ?? "")
    : "";
  return digest.startsWith("NEXT_REDIRECT");
}

async function runActionWithInlineError(
  action: (formData: FormData) => Promise<void>,
  formData: FormData,
  fallback: string
): Promise<ActionState> {
  try {
    await action(formData);
    return { ok: true };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return { ok: false, message: getActionErrorMessage(error, fallback) };
  }
}

function getInvoiceItemsFromForm(formData: FormData) {
  const rows = Array.from(formData.entries())
    .map(([key]) => {
      const match = key.match(/^batch-(\d+)$/);
      if (!match) return null;

      const index = match[1];
      return {
        index: Number(index),
        invoiceItemId: formData.has(`invoiceItemId-${index}`) ? String(formData.get(`invoiceItemId-${index}`)) : undefined,
        batchId: String(formData.get(`batch-${index}`) ?? ""),
        quantity: Number(formData.get(`quantity-${index}`) ?? 0),
        freeQuantity: Number(formData.get(`freeQuantity-${index}`) ?? 0),
        discountType: String(formData.get(`discountType-${index}`) ?? "none"),
        discountValue: Number(formData.get(`discountValue-${index}`) ?? 0)
      };
    })
    .filter((row): row is { index: number; invoiceItemId: string | undefined; batchId: string; quantity: number; freeQuantity: number; discountType: string; discountValue: number } => Boolean(row))
    .sort((a, b) => a.index - b.index)
    .map(({ invoiceItemId, batchId, quantity, freeQuantity, discountType, discountValue }) => ({
      invoiceItemId,
      batchId,
      quantity,
      freeQuantity,
      discountType,
      discountValue
    }))
    .filter((row) => row.batchId && row.quantity > 0);

  return rows;
}

function getRequiredPhysicalQuantityByBatch(items: { batchId: string; quantity: number; freeQuantity: number }[]) {
  const requiredByBatch = new Map<string, number>();
  for (const item of items) {
    requiredByBatch.set(
      item.batchId,
      (requiredByBatch.get(item.batchId) ?? 0) + item.quantity + item.freeQuantity
    );
  }
  return requiredByBatch;
}

function normalizedDiscountType(value: string) {
  return value === "amount" || value === "percentage" ? value : "none";
}

function normalizedDiscountValue(discountType: string, value: number) {
  return discountType === "none" ? 0 : Math.max(0, value);
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function calculateDiscountedLineTotal({
  unitPrice,
  quantity,
  discountType,
  discountValue,
  productName
}: {
  unitPrice: number;
  quantity: number;
  discountType: string;
  discountValue: number;
  productName: string;
}) {
  const subtotal = unitPrice * quantity;

  if (discountType === "amount" && discountValue > subtotal) {
    throw new Error(`Discount cannot be more than product total for ${productName}`);
  }

  if (discountType === "percentage" && discountValue > 100) {
    throw new Error(`Discount percentage cannot be more than 100 for ${productName}`);
  }

  const finalLineTotal =
    discountType === "amount"
      ? subtotal - discountValue
      : discountType === "percentage"
        ? subtotal - (subtotal * discountValue) / 100
        : subtotal;

  return roundMoney(Math.max(0, finalLineTotal));
}

function calculateInvoiceDiscountedTotal({
  subtotal,
  discountType,
  discountValue
}: {
  subtotal: number;
  discountType: string;
  discountValue: number;
}) {
  if (discountType === "amount" && discountValue > subtotal) {
    throw new Error("Invoice discount cannot be more than the invoice subtotal");
  }
  if (discountType === "percentage" && discountValue > 100) {
    throw new Error("Invoice discount percentage cannot be more than 100%");
  }

  const total = discountType === "amount"
    ? subtotal - discountValue
    : discountType === "percentage"
      ? subtotal - (subtotal * discountValue) / 100
      : subtotal;
  return roundMoney(Math.max(0, total));
}

function getReturnItemsFromForm(formData: FormData) {
  const rows = Array.from(formData.entries())
    .map(([key]) => {
      const match = key.match(/^batch-(\d+)$/);
      if (!match) return null;

      const index = match[1];
      return {
        index: Number(index),
        batchId: String(formData.get(`batch-${index}`) ?? ""),
        quantityReturned: Number(formData.get(`quantity-${index}`) ?? 0)
      };
    })
    .filter((row): row is { index: number; batchId: string; quantityReturned: number } => Boolean(row))
    .sort((a, b) => a.index - b.index)
    .map(({ batchId, quantityReturned }) => ({ batchId, quantityReturned }))
    .filter((row) => row.batchId && row.quantityReturned > 0);

  return rows;
}

async function getVehicleBatchBalances(
  tx: Prisma.TransactionClient,
  vehicleId: string,
  batchIds: string[],
  asOfDate: Date
) {
  const rows = await tx.vehicleStockLedger.groupBy({
    by: ["batchId"],
    where: {
      vehicleId,
      batchId: { in: batchIds },
      transactionDate: { lte: asOfDate }
    },
    _sum: { quantityChange: true }
  });

  return new Map(rows.map((row) => [row.batchId, row._sum.quantityChange ?? 0]));
}

async function getVehicleBatchBalance(
  tx: Prisma.TransactionClient,
  vehicleId: string,
  batchId: string,
  asOfDate: Date
) {
  const balances = await getVehicleBatchBalances(tx, vehicleId, [batchId], asOfDate);
  return Math.max(0, balances.get(batchId) ?? 0);
}

function applyWarehouseMovement(balance: number, movement: { transactionType: string; quantityChange: number }) {
  if (movement.transactionType === "load") return balance - movement.quantityChange;
  if (movement.transactionType === "return_to_warehouse") return balance + Math.abs(movement.quantityChange);
  return balance;
}

async function getSafeWarehouseAvailableFromDate(
  tx: Prisma.TransactionClient,
  batchId: string,
  fromDate: Date
) {
  const batch = await tx.productBatch.findUnique({
    where: { id: batchId },
    select: { receivedQuantity: true }
  });
  if (!batch) return 0;

  const movements = await tx.vehicleStockLedger.findMany({
    where: {
      batchId,
      transactionType: { in: ["load", "return_to_warehouse"] }
    },
    select: { transactionType: true, quantityChange: true, transactionDate: true },
    orderBy: [{ transactionDate: "asc" }, { createdAt: "asc" }]
  });

  let balance = batch.receivedQuantity;
  for (const movement of movements.filter((entry) => entry.transactionDate <= fromDate)) {
    balance = applyWarehouseMovement(balance, movement);
  }

  let minimumBalance = balance;
  for (const movement of movements.filter((entry) => entry.transactionDate > fromDate)) {
    balance = applyWarehouseMovement(balance, movement);
    minimumBalance = Math.min(minimumBalance, balance);
  }

  return Math.max(0, minimumBalance);
}

async function getSafeVehicleBatchAvailableFromDate(
  tx: Prisma.TransactionClient,
  vehicleId: string,
  batchId: string,
  fromDate: Date
) {
  const movements = await tx.vehicleStockLedger.findMany({
    where: { vehicleId, batchId },
    select: { quantityChange: true, transactionDate: true },
    orderBy: [{ transactionDate: "asc" }, { createdAt: "asc" }]
  });

  let balance = 0;
  for (const movement of movements.filter((entry) => entry.transactionDate <= fromDate)) {
    balance += movement.quantityChange;
  }

  let minimumBalance = balance;
  for (const movement of movements.filter((entry) => entry.transactionDate > fromDate)) {
    balance += movement.quantityChange;
    minimumBalance = Math.min(minimumBalance, balance);
  }

  return Math.max(0, minimumBalance);
}

async function getInvoiceVehicleBatchAvailable(
  tx: Prisma.TransactionClient,
  vehicleId: string,
  batchId: string,
  invoiceDate: Date
) {
  if (invoiceDate >= startOfToday()) {
    return getVehicleBatchBalance(tx, vehicleId, batchId, invoiceDate);
  }

  return getSafeVehicleBatchAvailableFromDate(tx, vehicleId, batchId, invoiceDate);
}

async function getInvoiceUnallocatedAmount(tx: Prisma.TransactionClient, invoiceId: string) {
  const invoice = await tx.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      totalAmount: true,
      allocations: { select: { amount: true } }
    }
  });
  if (!invoice) return 0;

  const allocated = invoice.allocations.reduce((sum, allocation) => sum + Number(allocation.amount), 0);
  return Math.max(0, Number(invoice.totalAmount) - allocated);
}

async function allocateAmountToInvoice(
  tx: Prisma.TransactionClient,
  paymentId: string,
  invoiceId: string,
  availableAmount: number
) {
  if (availableAmount <= 0) return 0;

  const remainingInvoiceAmount = await getInvoiceUnallocatedAmount(tx, invoiceId);
  const allocationAmount = Math.min(availableAmount, remainingInvoiceAmount);
  if (allocationAmount <= 0) return 0;

  await tx.paymentAllocation.create({
    data: {
      paymentId,
      invoiceId,
      amount: new Prisma.Decimal(allocationAmount)
    }
  });

  return allocationAmount;
}

async function reallocatePayment(
  tx: Prisma.TransactionClient,
  paymentId: string,
  preferredInvoiceId?: string | null,
  selectedInvoiceIds: string[] = []
) {
  const payment = await tx.payment.findUnique({
    where: { id: paymentId },
    include: { allocations: true }
  });
  if (!payment) throw new Error("Payment not found");

  const affectedInvoiceIds = new Set(payment.allocations.map((allocation) => allocation.invoiceId));
  const previousAllocationInvoiceIds = payment.allocations.map((allocation) => allocation.invoiceId);
  await tx.paymentAllocation.deleteMany({ where: { paymentId } });

  if (!paymentCountsTowardBalance(payment)) {
    if (payment.invoiceId) affectedInvoiceIds.add(payment.invoiceId);
    return affectedInvoiceIds;
  }

  let remainingPaymentAmount = Number(payment.amount);

  if (preferredInvoiceId) {
    const preferredInvoice = await tx.invoice.findUnique({
      where: { id: preferredInvoiceId },
      select: { id: true, shopId: true }
    });
    if (preferredInvoice && preferredInvoice.shopId === payment.shopId) {
      const allocated = await allocateAmountToInvoice(tx, payment.id, preferredInvoice.id, remainingPaymentAmount);
      remainingPaymentAmount -= allocated;
      affectedInvoiceIds.add(preferredInvoice.id);
    }
  }

  const priorityInvoiceIds = selectedInvoiceIds.length > 0 ? selectedInvoiceIds : previousAllocationInvoiceIds;

  for (const invoiceId of priorityInvoiceIds) {
    if (remainingPaymentAmount <= 0) break;
    if (invoiceId === preferredInvoiceId) continue;

    const selectedInvoice = await tx.invoice.findUnique({
      where: { id: invoiceId },
      select: { id: true, shopId: true }
    });
    if (!selectedInvoice || selectedInvoice.shopId !== payment.shopId) continue;

    const allocated = await allocateAmountToInvoice(tx, payment.id, selectedInvoice.id, remainingPaymentAmount);
    if (allocated > 0) {
      remainingPaymentAmount -= allocated;
      affectedInvoiceIds.add(selectedInvoice.id);
    }
  }

  if (remainingPaymentAmount > 0) {
    const invoices = await tx.invoice.findMany({
      where: { shopId: payment.shopId },
      orderBy: [{ invoiceDate: "asc" }, { createdAt: "asc" }],
      select: { id: true }
    });

    for (const invoice of invoices) {
      if (invoice.id === preferredInvoiceId) continue;
      if (selectedInvoiceIds.includes(invoice.id)) continue;
      const allocated = await allocateAmountToInvoice(tx, payment.id, invoice.id, remainingPaymentAmount);
      if (allocated > 0) {
        remainingPaymentAmount -= allocated;
        affectedInvoiceIds.add(invoice.id);
      }
      if (remainingPaymentAmount <= 0) break;
    }
  }

  return affectedInvoiceIds;
}

async function refreshInvoices(invoiceIds: Iterable<string>) {
  for (const invoiceId of new Set(invoiceIds)) {
    await refreshInvoicePaidStatus(invoiceId);
  }
}

function getSelectedInvoiceIds(formData: FormData) {
  return formData
    .getAll("allocateInvoiceId")
    .map((value) => String(value))
    .filter(Boolean);
}

function getManualPaymentAllocations(formData: FormData) {
  return getSelectedInvoiceIds(formData)
    .map((invoiceId) => ({
      invoiceId,
      amount: Number(formData.get(`allocationAmount-${invoiceId}`) ?? 0)
    }))
    .filter((allocation) => allocation.invoiceId && allocation.amount > 0);
}

function getSafeRedirectPath(formData: FormData, fallback: string) {
  const redirectTo = String(formData.get("redirectTo") ?? "");
  if (!redirectTo.startsWith("/") || redirectTo.startsWith("//")) return fallback;
  return redirectTo;
}

export async function loginAction(formData: FormData) {
  const ok = await login(String(formData.get("username") ?? ""), String(formData.get("password") ?? ""));
  if (!ok) redirect("/login?error=1");
  redirect("/");
}

export async function logoutAction() {
  await logout();
  redirect("/login");
}

export async function updateOwnerAction(formData: FormData) {
  const id = String(formData.get("id"));
  const username = String(formData.get("username") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!username) throw new Error("Username is required");

  await prisma.owner.update({
    where: { id },
    data: {
      username,
      ...(password ? { passwordHash: await bcrypt.hash(password, 12) } : {})
    }
  });
  revalidatePath("/account");
}

export async function productScanAction(formData: FormData) {
  const code = String(formData.get("q") ?? formData.get("scan") ?? "").trim();
  const supplierId = String(formData.get("supplierId") ?? "").trim();

  if (!code) redirect("/products");

  const matches = await prisma.product.findMany({
    where: {
      ...(supplierId ? { supplierId } : {}),
      OR: [{ barcode: code }, { itemCode: code }]
    },
    select: { id: true },
    take: 2
  });

  if (matches.length === 1) {
    redirect(`/products/${matches[0].id}`);
  }

  if (matches.length > 1) {
    redirect(`/products?q=${encodeURIComponent(code)}`);
  }

  redirect(`/products?q=${encodeURIComponent(code)}`);
}

export async function createSupplierAction(formData: FormData) {
  const data = supplierSchema.parse(Object.fromEntries(formData));
  await prisma.supplier.create({ data });
  revalidatePath("/suppliers");
}

export async function updateSupplierAction(formData: FormData) {
  const id = String(formData.get("id"));
  const data = supplierSchema.parse(Object.fromEntries(formData));
  await prisma.supplier.update({ where: { id }, data });
  revalidatePath("/suppliers");
  revalidatePath(`/suppliers/${id}`);
  redirect(`/suppliers/${id}`);
}

export async function deleteSupplierAction(formData: FormData) {
  const id = String(formData.get("id"));
  await prisma.supplier.delete({ where: { id } });
  revalidatePath("/suppliers");
  redirect("/suppliers");
}

export async function createSalesRepAction(formData: FormData) {
  const data = salesRepSchema.parse(Object.fromEntries(formData));
  const assignedProductIds = formData.getAll("assignedProductIds").map(String).filter(Boolean);

  const rep = await prisma.$transaction(async (tx) => {
    const created = await tx.salesRep.create({
      data: {
        name: data.name,
        supplierId: data.supplierId,
        phone: data.phone,
        notes: data.notes
      }
    });

    if (assignedProductIds.length > 0) {
      await tx.product.updateMany({
        where: { id: { in: assignedProductIds }, supplierId: data.supplierId },
        data: { repId: created.id }
      });
    }

    return created;
  });

  revalidatePath("/sales-reps");
  revalidatePath("/suppliers");
  revalidatePath(`/suppliers/${data.supplierId}`);
  revalidatePath("/products");
  return { id: rep.id };
}

export async function updateSalesRepAction(formData: FormData) {
  const id = String(formData.get("id"));
  const data = salesRepSchema.parse(Object.fromEntries(formData));
  const assignedProductIds = formData.getAll("assignedProductIds").map(String).filter(Boolean);

  await prisma.$transaction(async (tx) => {
    await tx.salesRep.update({
      where: { id },
      data: {
        name: data.name,
        supplierId: data.supplierId,
        phone: data.phone,
        notes: data.notes
      }
    });

    await tx.product.updateMany({
      where: { repId: id, id: { notIn: assignedProductIds } },
      data: { repId: null }
    });

    if (assignedProductIds.length > 0) {
      await tx.product.updateMany({
        where: { id: { in: assignedProductIds }, supplierId: data.supplierId },
        data: { repId: id }
      });
    }
  });

  revalidatePath("/sales-reps");
  revalidatePath("/suppliers");
  revalidatePath(`/suppliers/${data.supplierId}`);
  revalidatePath("/products");
}

export async function deleteSalesRepAction(formData: FormData) {
  const id = String(formData.get("id"));
  const rep = await prisma.salesRep.findUnique({ where: { id }, select: { supplierId: true } });
  if (!rep) throw new Error("Sales rep not found");

  await prisma.$transaction(async (tx) => {
    await tx.product.updateMany({
      where: { repId: id },
      data: { repId: null }
    });
    await tx.salesRep.delete({ where: { id } });
  });

  revalidatePath("/sales-reps");
  revalidatePath("/suppliers");
  revalidatePath(`/suppliers/${rep.supplierId}`);
  revalidatePath("/products");
}

export async function updateProductRepInlineAction(productId: string, repId: string | null) {
  const product = await prisma.product.update({
    where: { id: productId },
    data: { repId: repId || null },
    select: { supplierId: true }
  });
  revalidatePath("/suppliers");
  revalidatePath(`/suppliers/${product.supplierId}`);
  revalidatePath("/products");
  revalidatePath("/sales-reps");
  return { ok: true };
}

async function getRepCommittedStock(repId: string, productId: string) {
  const vehicles = await prisma.vehicle.findMany({
    where: { repId },
    select: { id: true }
  });
  if (vehicles.length === 0) {
    return { inVehicle: 0, sold: 0, minRequired: 0 };
  }

  const ledgerRows = await prisma.vehicleStockLedger.groupBy({
    by: ["transactionType"],
    where: {
      vehicleId: { in: vehicles.map((v) => v.id) },
      productId
    },
    _sum: { quantityChange: true }
  });

  let inVehicle = 0;
  let sold = 0;
  for (const row of ledgerRows) {
    const qtyChange = row._sum.quantityChange ?? 0;
    inVehicle += qtyChange;
    if (row.transactionType === "sale") {
      sold += Math.abs(qtyChange);
    }
  }
  inVehicle = Math.max(0, inVehicle);
  return { inVehicle, sold, minRequired: inVehicle };
}

export async function allocateRepProductStockAction(formData: FormData) {
  const repId = String(formData.get("repId") ?? "");
  const productId = String(formData.get("productId") ?? "");
  const quantity = Math.max(0, parseInt(String(formData.get("quantity") ?? "0"), 10));

  if (!repId || !productId) throw new Error("Rep ID and Product ID are required");

  const [rep, product, committed] = await Promise.all([
    prisma.salesRep.findUnique({ where: { id: repId }, select: { id: true, supplierId: true } }),
    prisma.product.findUnique({ where: { id: productId }, select: { id: true, supplierId: true } }),
    getRepCommittedStock(repId, productId)
  ]);

  if (!rep || !product) throw new Error("Rep or Product not found");
  if (rep.supplierId !== product.supplierId) {
    throw new Error("This product does not belong to the sales rep's supplier");
  }

  if (quantity === 0) {
    if (committed.minRequired > 0) {
      throw new Error(
        `Cannot remove allocation while ${committed.minRequired} units are currently in vehicle.`
      );
    }
    // If quantity is 0, remove allocation
    await prisma.repProductStock.deleteMany({
      where: { repId, productId }
    });
  } else {
    if (quantity < committed.minRequired) {
      throw new Error(
        `Cannot reduce allocation to ${quantity} units. Minimum required is ${committed.minRequired} units (currently in vehicle).`
      );
    }
    // Check total company stock and allocations of other reps
    const asOfAll = new Date(Date.UTC(9999, 11, 31));
    const [stockMap, otherAllocations] = await Promise.all([
      getCompanyStockByProductIds([productId], asOfAll),
      prisma.repProductStock.findMany({
        where: {
          productId,
          repId: { not: repId }
        },
        select: { allocatedQuantity: true }
      })
    ]);

    const totalStock = stockMap.get(productId) ?? 0;
    const otherAllocated = otherAllocations.reduce((sum, a) => sum + a.allocatedQuantity, 0);
    const maxAvailable = Math.max(0, totalStock - otherAllocated);

    if (quantity > maxAvailable) {
      throw new Error(
        `Cannot allocate ${quantity} units. Only ${maxAvailable} units are available in warehouse (Total: ${totalStock}, Already allocated to other reps: ${otherAllocated}).`
      );
    }

    // Upsert allocation
    await prisma.repProductStock.upsert({
      where: {
        repId_productId: { repId, productId }
      },
      create: {
        repId,
        productId,
        allocatedQuantity: quantity
      },
      update: {
        allocatedQuantity: quantity
      }
    });

    // Also link the repId on product if it's currently null
    await prisma.product.update({
      where: { id: productId },
      data: { repId }
    });
  }

  revalidatePath("/sales-reps");
  revalidatePath("/suppliers");
  revalidatePath(`/suppliers/${rep.supplierId}`);
  revalidatePath("/products");
  return { ok: true };
}

export async function deleteRepProductStockAction(formData: FormData) {
  const repId = String(formData.get("repId") ?? "");
  const productId = String(formData.get("productId") ?? "");

  if (!repId || !productId) throw new Error("Rep ID and Product ID are required");

  const [rep, committed] = await Promise.all([
    prisma.salesRep.findUnique({
      where: { id: repId },
      select: { supplierId: true }
    }),
    getRepCommittedStock(repId, productId)
  ]);

  if (committed.minRequired > 0) {
    throw new Error(
      `Cannot remove allocation while ${committed.minRequired} units are currently in vehicle.`
    );
  }

  await prisma.repProductStock.deleteMany({
    where: { repId, productId }
  });

  revalidatePath("/sales-reps");
  revalidatePath("/suppliers");
  if (rep) {
    revalidatePath(`/suppliers/${rep.supplierId}`);
  }
  revalidatePath("/products");
  return { ok: true };
}

export async function createVehicleAction(formData: FormData) {
  const data = vehicleSchema.parse(Object.fromEntries(formData));
  await prisma.vehicle.create({ data });
  revalidatePath("/vehicles");
}

export async function updateVehicleAction(formData: FormData) {
  const id = String(formData.get("id"));
  const data = vehicleSchema.parse(Object.fromEntries(formData));
  await prisma.vehicle.update({ where: { id }, data });
  revalidatePath("/vehicles");
  redirect("/vehicles");
}

export async function deleteVehicleAction(formData: FormData) {
  const id = String(formData.get("id"));
  await prisma.vehicle.delete({ where: { id } });
  revalidatePath("/vehicles");
}

export async function createShopAction(formData: FormData) {
  const data = shopSchema.parse(Object.fromEntries(formData));
  const shop = await prisma.shop.create({ data });
  revalidatePath("/shops");
  return { id: shop.id };
}

export async function updateShopAction(formData: FormData) {
  const id = String(formData.get("id"));
  const data = shopSchema.parse(Object.fromEntries(formData));
  await prisma.shop.update({ where: { id }, data });
  revalidatePath("/shops");
  revalidatePath(`/shops/${id}`);
  redirect(`/shops/${id}`);
}

export async function deleteShopAction(formData: FormData) {
  const id = String(formData.get("id"));
  await prisma.shop.delete({ where: { id } });
  revalidatePath("/shops");
  redirect("/shops");
}

export async function createProductAction(formData: FormData) {
  const data = productSchema.parse(Object.fromEntries(formData));
  const existing = await prisma.product.findFirst({
    where: {
      supplierId: data.supplierId,
      OR: [
        ...(data.barcode ? [{ barcode: data.barcode }] : []),
        { name: data.name, measurement: data.measurement }
      ]
    },
    select: { name: true, measurement: true }
  });
  if (existing) {
    return { error: `${existing.name} ${existing.measurement} already exists for this supplier.` };
  }
  const product = await prisma.product.create({
    data: {
      supplierId: data.supplierId,
      repId: data.repId || null,
      name: data.name,
      measurement: data.measurement,
      barcode: data.barcode,
      itemCode: data.itemCode,
      sellingPrice: new Prisma.Decimal(data.sellingPrice),
      mrp: data.mrp === null ? null : new Prisma.Decimal(data.mrp)
    }
  });
  revalidatePath("/products");
  return { id: product.id, error: undefined };
}

export async function updateProductAction(formData: FormData) {
  const id = String(formData.get("id"));
  const data = productSchema.parse(Object.fromEntries(formData));
  await prisma.product.update({
    where: { id },
    data: {
      supplierId: data.supplierId,
      repId: data.repId || null,
      name: data.name,
      measurement: data.measurement,
      barcode: data.barcode,
      itemCode: data.itemCode,
      sellingPrice: new Prisma.Decimal(data.sellingPrice),
      mrp: data.mrp === null ? null : new Prisma.Decimal(data.mrp)
    }
  });
  revalidatePath("/products");
  revalidatePath(`/products/${id}`);
  redirect(`/products/${id}`);
}

export async function deleteProductAction(formData: FormData) {
  const id = String(formData.get("id"));
  await prisma.product.delete({ where: { id } });
  revalidatePath("/products");
  redirect("/products");
}

export async function receiveBatchAction(formData: FormData) {
  const data = batchSchema.parse(Object.fromEntries(formData));
  await prisma.productBatch.create({
    data: {
      productId: data.productId,
      receivedQuantity: data.receivedQuantity,
      costPrice: new Prisma.Decimal(data.costPrice),
      expiryDate: dateInputToDate(data.expiryDate),
      receivedDate: dateInputToDate(data.receivedDate)
    }
  });
  revalidatePath("/stock");
  revalidatePath(`/products/${data.productId}`);
  redirect("/stock");
}

export async function updateBatchAction(formData: FormData) {
  const id = String(formData.get("id"));
  const data = batchSchema.parse(Object.fromEntries(formData));
  const usedInInvoices = await prisma.invoiceItem.count({ where: { batchId: id } });
  if (usedInInvoices > 0) {
    throw new Error("This batch is already used in invoices, so it cannot be edited.");
  }

  const batch = await prisma.productBatch.update({
    where: { id },
    data: {
      productId: data.productId,
      receivedQuantity: data.receivedQuantity,
      costPrice: new Prisma.Decimal(data.costPrice),
      expiryDate: dateInputToDate(data.expiryDate),
      receivedDate: dateInputToDate(data.receivedDate)
    }
  });
  revalidatePath("/stock");
  revalidatePath(`/products/${batch.productId}`);
  redirect("/stock");
}

export async function deleteBatchAction(formData: FormData) {
  const id = String(formData.get("id"));
  const batch = await prisma.productBatch.delete({ where: { id } });
  revalidatePath("/stock");
  revalidatePath(`/products/${batch.productId}`);
  redirect("/stock");
}

async function validateRepLoadQuota(
  tx: Prisma.TransactionClient,
  vehicleId: string,
  productId: string,
  productName: string,
  quantityLoaded: number
) {
  const vehicle = await tx.vehicle.findUnique({
    where: { id: vehicleId },
    include: { rep: true }
  });

  if (!vehicle?.repId) return;

  const allocation = await tx.repProductStock.findUnique({
    where: {
      repId_productId: {
        repId: vehicle.repId,
        productId
      }
    }
  });

  if (!allocation || allocation.allocatedQuantity <= 0) {
    throw new Error(`Product "${productName}" is not allocated to sales rep ${vehicle.rep?.name ?? ""}.`);
  }

  const vehicleStockRows = await getVehicleStockRows(vehicleId, new Date(Date.UTC(9999, 11, 31)), tx);
  const currentInVehicle = vehicleStockRows
    .filter((r) => r.productId === productId)
    .reduce((sum, r) => sum + r.balance, 0);

  const remainingQuota = Math.max(0, allocation.allocatedQuantity - currentInVehicle);
  if (quantityLoaded > remainingQuota) {
    throw new Error(
      `Cannot load ${quantityLoaded} units. Only ${remainingQuota} units remain of ${vehicle.rep?.name}'s allocated quota (${allocation.allocatedQuantity} total allocated, ${currentInVehicle} in vehicle).`
    );
  }
}

export async function createVehicleLoadAction(formData: FormData) {
  const data = vehicleLoadSchema.parse(Object.fromEntries(formData));
  const redirectTo = getSafeRedirectPath(formData, `/operations/vehicle-stock?vehicleId=${data.vehicleId}`);
  const loadDate = dateInputToDate(data.loadDate);

  await prisma.$transaction(async (tx) => {
    const batch = await tx.productBatch.findUnique({
      where: { id: data.batchId },
      include: { product: true }
    });
    if (!batch) throw new Error("Selected batch was not found");

    const warehouseBalance = await getSafeWarehouseAvailableFromDate(tx, data.batchId, loadDate);
    if (data.quantityLoaded > warehouseBalance) {
      throw new Error(`Only ${warehouseBalance} items are available in warehouse for this batch`);
    }

    await validateRepLoadQuota(tx, data.vehicleId, batch.productId, batch.product.name, data.quantityLoaded);

    const createdLoad = await tx.vehicleLoad.create({
      data: {
        vehicleId: data.vehicleId,
        loadDate
      }
    });

    const loadItem = await tx.vehicleLoadItem.create({
      data: {
        loadId: createdLoad.id,
        batchId: data.batchId,
        quantityLoaded: data.quantityLoaded
      }
    });

    await tx.vehicleStockLedger.create({
      data: {
        vehicleId: data.vehicleId,
        productId: batch.productId,
        batchId: data.batchId,
        transactionType: "load",
        quantityChange: data.quantityLoaded,
        transactionDate: loadDate,
        loadItemId: loadItem.id
      }
    });

    return createdLoad;
  });

  revalidatePath("/operations/vehicle-stock");
  revalidatePath("/stock");
  redirect(redirectTo);
}

export async function createVehicleLoadFormAction(_previousState: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const data = vehicleLoadSchema.parse(Object.fromEntries(formData));
    const loadDate = dateInputToDate(data.loadDate);

    await prisma.$transaction(async (tx) => {
      const batch = await tx.productBatch.findUnique({
        where: { id: data.batchId },
        include: { product: true }
      });
      if (!batch) throw new Error("Selected batch was not found");

      const warehouseBalance = await getSafeWarehouseAvailableFromDate(tx, data.batchId, loadDate);
      if (data.quantityLoaded > warehouseBalance) {
        throw new Error(`Only ${warehouseBalance} units are available in warehouse for ${batch.product.name}. Reduce the quantity and try again.`);
      }

      // If vehicle has an assigned sales rep, validate their allocated stock quota
      await validateRepLoadQuota(tx, data.vehicleId, batch.productId, batch.product.name, data.quantityLoaded);

      const createdLoad = await tx.vehicleLoad.create({
        data: {
          vehicleId: data.vehicleId,
          loadDate
        }
      });

      const loadItem = await tx.vehicleLoadItem.create({
        data: {
          loadId: createdLoad.id,
          batchId: data.batchId,
          quantityLoaded: data.quantityLoaded
        }
      });

      await tx.vehicleStockLedger.create({
        data: {
          vehicleId: data.vehicleId,
          productId: batch.productId,
          batchId: data.batchId,
          transactionType: "load",
          quantityChange: data.quantityLoaded,
          transactionDate: loadDate,
          loadItemId: loadItem.id
        }
      });
    });

    revalidatePath("/operations/vehicle-stock");
    revalidatePath("/stock");
    revalidatePath("/sales-reps");
    revalidatePath("/suppliers", "layout");
    return { ok: true, message: "Vehicle load saved." };
  } catch (error) {
    return { ok: false, message: getActionErrorMessage(error, "Unable to save vehicle load.") };
  }
}

async function adjustRepAllocatedStockForInvoice(
  tx: Prisma.TransactionClient,
  vehicleId: string | null | undefined,
  items: { productId: string; quantity: number; freeQuantity: number }[],
  direction: "deduct" | "restore"
) {
  if (!vehicleId || items.length === 0) return;

  const vehicle = await tx.vehicle.findUnique({
    where: { id: vehicleId },
    select: { repId: true }
  });

  if (!vehicle?.repId) return;

  const qtyByProductId = new Map<string, number>();
  for (const item of items) {
    const physicalQty = item.quantity + item.freeQuantity;
    if (physicalQty > 0) {
      qtyByProductId.set(item.productId, (qtyByProductId.get(item.productId) ?? 0) + physicalQty);
    }
  }

  for (const [productId, qty] of qtyByProductId) {
    const existing = await tx.repProductStock.findUnique({
      where: {
        repId_productId: {
          repId: vehicle.repId,
          productId
        }
      }
    });

    if (direction === "deduct") {
      if (!existing) continue;
      await tx.repProductStock.update({
        where: { id: existing.id },
        data: { allocatedQuantity: Math.max(0, existing.allocatedQuantity - qty) }
      });
    } else if (existing) {
      await tx.repProductStock.update({
        where: { id: existing.id },
        data: { allocatedQuantity: existing.allocatedQuantity + qty }
      });
    } else {
      await tx.repProductStock.create({
        data: {
          repId: vehicle.repId,
          productId,
          allocatedQuantity: qty
        }
      });
    }
  }
}

export async function createInvoiceAction(formData: FormData) {
  const data = invoiceSchema.parse({
    ...Object.fromEntries(formData),
    items: getInvoiceItemsFromForm(formData)
  });
  const invoiceDate = dateInputToDate(data.invoiceDate);

  const invoice = await prisma.$transaction(async (tx) => {
    const batches = await tx.productBatch.findMany({
      where: { id: { in: data.items.map((item) => item.batchId) } },
      include: { product: true }
    });
    const batchById = new Map(batches.map((batch) => [batch.id, batch]));

    for (const [batchId, requiredQuantity] of getRequiredPhysicalQuantityByBatch(data.items)) {
      const batch = batchById.get(batchId);
      if (!batch) throw new Error("Selected batch was not found");
      const available = await getInvoiceVehicleBatchAvailable(tx, data.vehicleId, batchId, invoiceDate);
      if (requiredQuantity > available) {
        throw new Error(`Only ${available} units are available on vehicle for ${batch.product.name} ${batch.product.measurement} in the selected expiry batch; ${requiredQuantity} are required including free quantity`);
      }
    }

    const subtotal = data.items.reduce((sum, item) => {
      const batch = batchById.get(item.batchId);
      if (!batch) return sum;
      const discountType = normalizedDiscountType(item.discountType);
      const discountValue = normalizedDiscountValue(discountType, item.discountValue);
      return sum + calculateDiscountedLineTotal({
        unitPrice: Number(batch.product.sellingPrice),
        quantity: item.quantity,
        discountType,
        discountValue,
        productName: `${batch.product.name} ${batch.product.measurement}`
      });
    }, 0);
    const invoiceDiscountType = normalizedDiscountType(data.invoiceDiscountType);
    const invoiceDiscountValue = normalizedDiscountValue(invoiceDiscountType, data.invoiceDiscountValue);
    const total = calculateInvoiceDiscountedTotal({
      subtotal,
      discountType: invoiceDiscountType,
      discountValue: invoiceDiscountValue
    });

    const createdInvoice = await tx.invoice.create({
      data: {
        shopId: data.shopId,
        vehicleId: data.vehicleId,
        invoiceType: "sale",
        invoiceDate,
        invoiceDiscountType,
        invoiceDiscountValue: new Prisma.Decimal(invoiceDiscountValue),
        totalAmount: new Prisma.Decimal(total)
      }
    });

    for (const item of data.items) {
      const batch = batchById.get(item.batchId);
      if (!batch) throw new Error("Selected batch was not found");
      const unitPrice = batch.product.sellingPrice;
      const discountType = normalizedDiscountType(item.discountType);
      const discountValue = normalizedDiscountValue(discountType, item.discountValue);
      const lineTotal = calculateDiscountedLineTotal({
        unitPrice: Number(unitPrice),
        quantity: item.quantity,
        discountType,
        discountValue,
        productName: `${batch.product.name} ${batch.product.measurement}`
      });
      const invoiceItem = await tx.invoiceItem.create({
        data: {
          invoiceId: createdInvoice.id,
          productId: batch.productId,
          batchId: batch.id,
          quantity: item.quantity,
          freeQuantity: item.freeQuantity,
          unitPrice,
          discountType,
          discountValue: new Prisma.Decimal(discountValue),
          lineTotal: new Prisma.Decimal(lineTotal)
        }
      });

      await tx.vehicleStockLedger.create({
        data: {
          vehicleId: data.vehicleId,
          productId: batch.productId,
          batchId: batch.id,
          transactionType: "sale",
          quantityChange: -(item.quantity + item.freeQuantity),
          transactionDate: invoiceDate,
          invoiceItemId: invoiceItem.id
        }
      });
    }

    await adjustRepAllocatedStockForInvoice(
      tx,
      data.vehicleId,
      data.items.map((item) => ({
        productId: batchById.get(item.batchId)!.productId,
        quantity: item.quantity,
        freeQuantity: item.freeQuantity
      })),
      "deduct"
    );

    return createdInvoice;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  revalidatePath("/invoices");
  revalidatePath(`/shops/${data.shopId}`);
  revalidatePath("/operations/vehicle-stock");
  revalidatePath("/sales-reps");
  revalidatePath("/suppliers", "layout");
  revalidatePath("/products");
  redirect(`/invoices/${invoice.id}`);
}

export async function createInvoiceFormAction(_previousState: ActionState, formData: FormData): Promise<ActionState> {
  return runActionWithInlineError(createInvoiceAction, formData, "Unable to create invoice.");
}

export async function createOpeningInvoiceAction(formData: FormData) {
  const data = openingInvoiceSchema.parse(Object.fromEntries(formData));

  const invoice = await prisma.$transaction(async (tx) => {
    const createdInvoice = await tx.invoice.create({
      data: {
        shopId: data.shopId,
        invoiceType: "opening",
        referenceNumber: data.referenceNumber,
        notes: data.notes,
        invoiceDate: dateInputToDate(data.invoiceDate),
        totalAmount: new Prisma.Decimal(data.totalAmount),
        paidStatus: data.alreadyPaidAmount > 0 ? "partial" : "unpaid"
      }
    });

    if (data.alreadyPaidAmount > 0) {
      const payment = await tx.payment.create({
        data: {
          shopId: data.shopId,
          invoiceId: createdInvoice.id,
          paymentDate: dateInputToDate(data.invoiceDate),
          amount: new Prisma.Decimal(data.alreadyPaidAmount),
          method: "cash",
          notes: "Opening paid amount"
        }
      });

      await tx.paymentAllocation.create({
        data: {
          paymentId: payment.id,
          invoiceId: createdInvoice.id,
          amount: new Prisma.Decimal(data.alreadyPaidAmount)
        }
      });
    }

    return createdInvoice;
  });

  revalidatePath("/invoices");
  revalidatePath(`/shops/${data.shopId}`);
  redirect(`/invoices/${invoice.id}`);
}

export async function createOpeningInvoiceFormAction(_previousState: ActionState, formData: FormData): Promise<ActionState> {
  return runActionWithInlineError(createOpeningInvoiceAction, formData, "Unable to save old invoice.");
}

export async function updateInvoiceAction(formData: FormData) {
  const invoiceId = String(formData.get("invoiceId"));
  const data = invoiceSchema.parse({
    ...Object.fromEntries(formData),
    items: getInvoiceItemsFromForm(formData)
  });
  const invoiceDate = dateInputToDate(data.invoiceDate);

  await prisma.$transaction(async (tx) => {
    const existing = await tx.invoice.findUnique({
      where: { id: invoiceId },
      include: { allocations: true, payments: true, items: true }
    });
    if (!existing) throw new Error("Invoice not found");
    if (existing.invoiceType === "opening") throw new Error("Old invoices cannot be edited here");
    if (existing.allocations.length > 0 || existing.payments.length > 0) {
      throw new Error("Invoices with payments cannot be edited");
    }

    const originalItems = new Map(existing.items.map((item) => [item.id, item]));
    const getItemUnitPrice = (item: { invoiceItemId?: string }, currentPrice: Prisma.Decimal) =>
      item.invoiceItemId ? originalItems.get(item.invoiceItemId)!.unitPrice : currentPrice;
    const retainedItemIds = new Set<string>();
    for (const item of data.items) {
      if (!item.invoiceItemId) continue;
      const original = originalItems.get(item.invoiceItemId);
      if (!original || original.batchId !== item.batchId || retainedItemIds.has(item.invoiceItemId)) {
        throw new Error("Invoice item is invalid. Reload the invoice and try again.");
      }
      retainedItemIds.add(item.invoiceItemId);
    }

    await adjustRepAllocatedStockForInvoice(tx, existing.vehicleId, existing.items, "restore");
    await tx.invoiceItem.deleteMany({ where: { invoiceId } });

    const batches = await tx.productBatch.findMany({
      where: { id: { in: data.items.map((item) => item.batchId) } },
      include: { product: true }
    });
    const batchById = new Map(batches.map((batch) => [batch.id, batch]));

    for (const [batchId, requiredQuantity] of getRequiredPhysicalQuantityByBatch(data.items)) {
      const batch = batchById.get(batchId);
      if (!batch) throw new Error("Selected batch was not found");
      const available = await getInvoiceVehicleBatchAvailable(tx, data.vehicleId, batchId, invoiceDate);
      if (requiredQuantity > available) {
        throw new Error(`Only ${available} units are available on vehicle for ${batch.product.name} ${batch.product.measurement} in the selected expiry batch; ${requiredQuantity} are required including free quantity`);
      }
    }

    const subtotal = data.items.reduce((sum, item) => {
      const batch = batchById.get(item.batchId);
      if (!batch) return sum;
      const discountType = normalizedDiscountType(item.discountType);
      const discountValue = normalizedDiscountValue(discountType, item.discountValue);
      return sum + calculateDiscountedLineTotal({
        unitPrice: Number(getItemUnitPrice(item, batch.product.sellingPrice)),
        quantity: item.quantity,
        discountType,
        discountValue,
        productName: `${batch.product.name} ${batch.product.measurement}`
      });
    }, 0);
    const invoiceDiscountType = normalizedDiscountType(data.invoiceDiscountType);
    const invoiceDiscountValue = normalizedDiscountValue(invoiceDiscountType, data.invoiceDiscountValue);
    const total = calculateInvoiceDiscountedTotal({
      subtotal,
      discountType: invoiceDiscountType,
      discountValue: invoiceDiscountValue
    });

    await tx.invoice.update({
      where: { id: invoiceId },
      data: {
        shopId: data.shopId,
        vehicleId: data.vehicleId,
        invoiceDate,
        invoiceDiscountType,
        invoiceDiscountValue: new Prisma.Decimal(invoiceDiscountValue),
        totalAmount: new Prisma.Decimal(total),
        paidStatus: "unpaid"
      }
    });

    for (const item of data.items) {
      const batch = batchById.get(item.batchId);
      if (!batch) throw new Error("Selected batch was not found");
      const unitPrice = getItemUnitPrice(item, batch.product.sellingPrice);
      const discountType = normalizedDiscountType(item.discountType);
      const discountValue = normalizedDiscountValue(discountType, item.discountValue);
      const lineTotal = calculateDiscountedLineTotal({
        unitPrice: Number(unitPrice),
        quantity: item.quantity,
        discountType,
        discountValue,
        productName: `${batch.product.name} ${batch.product.measurement}`
      });
      const invoiceItem = await tx.invoiceItem.create({
        data: {
          invoiceId,
          productId: batch.productId,
          batchId: batch.id,
          quantity: item.quantity,
          freeQuantity: item.freeQuantity,
          unitPrice,
          discountType,
          discountValue: new Prisma.Decimal(discountValue),
          lineTotal: new Prisma.Decimal(lineTotal)
        }
      });

      await tx.vehicleStockLedger.create({
        data: {
          vehicleId: data.vehicleId,
          productId: batch.productId,
          batchId: batch.id,
          transactionType: "sale",
          quantityChange: -(item.quantity + item.freeQuantity),
          transactionDate: invoiceDate,
          invoiceItemId: invoiceItem.id
        }
      });
    }

    await adjustRepAllocatedStockForInvoice(
      tx,
      data.vehicleId,
      data.items.map((item) => ({
        productId: batchById.get(item.batchId)!.productId,
        quantity: item.quantity,
        freeQuantity: item.freeQuantity
      })),
      "deduct"
    );
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  revalidatePath("/invoices");
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath(`/shops/${data.shopId}`);
  revalidatePath("/operations/vehicle-stock");
  revalidatePath("/sales-reps");
  revalidatePath("/suppliers", "layout");
  revalidatePath("/products");
  redirect(`/invoices/${invoiceId}`);
}

export async function updateInvoiceFormAction(_previousState: ActionState, formData: FormData): Promise<ActionState> {
  return runActionWithInlineError(updateInvoiceAction, formData, "Unable to update invoice.");
}

export async function createVehicleReturnAction(formData: FormData) {
  const data = vehicleReturnSchema.parse({
    ...Object.fromEntries(formData),
    items: getReturnItemsFromForm(formData)
  });
  const redirectTo = getSafeRedirectPath(formData, `/operations/vehicle-stock?vehicleId=${data.vehicleId}`);
  const returnDate = dateInputToDate(data.returnDate);

  await prisma.$transaction(async (tx) => {
    const batches = await tx.productBatch.findMany({
      where: { id: { in: data.items.map((item) => item.batchId) } },
      include: { product: true }
    });
    const batchById = new Map(batches.map((batch) => [batch.id, batch]));
    const balances = await getVehicleBatchBalances(tx, data.vehicleId, data.items.map((item) => item.batchId), returnDate);

    for (const item of data.items) {
      const batch = batchById.get(item.batchId);
      if (!batch) throw new Error("Selected batch was not found");
      const available = await getSafeVehicleBatchAvailableFromDate(tx, data.vehicleId, item.batchId, returnDate);
      if (item.quantityReturned > available) {
        throw new Error(`Only ${available} items are available on vehicle for ${batch.product.name}`);
      }
    }

    const createdReturn = await tx.vehicleReturn.create({
      data: {
        vehicleId: data.vehicleId,
        returnDate,
        notes: data.notes
      }
    });

    for (const item of data.items) {
      const batch = batchById.get(item.batchId);
      if (!batch) throw new Error("Selected batch was not found");
      const balance = balances.get(item.batchId) ?? 0;
      const returnItem = await tx.vehicleReturnItem.create({
        data: {
          returnId: createdReturn.id,
          batchId: batch.id,
          quantityExpected: balance,
          quantityReturned: item.quantityReturned
        }
      });

      await tx.vehicleStockLedger.create({
        data: {
          vehicleId: data.vehicleId,
          productId: batch.productId,
          batchId: batch.id,
          transactionType: "return_to_warehouse",
          quantityChange: -item.quantityReturned,
          transactionDate: returnDate,
          returnItemId: returnItem.id
        }
      });
    }

    return createdReturn;
  });

  revalidatePath("/operations/vehicle-stock");
  revalidatePath("/stock");
  redirect(redirectTo);
}

export async function createVehicleReturnFormAction(_previousState: ActionState, formData: FormData): Promise<ActionState> {
  return runActionWithInlineError(createVehicleReturnAction, formData, "Unable to save return.");
}

export async function deleteVehicleReturnAction(formData: FormData) {
  const id = String(formData.get("returnId") ?? "");
  const redirectTo = getSafeRedirectPath(formData, "/operations/vehicle-stock");
  if (!id) throw new Error("Return record is required");

  const vehicleReturn = await prisma.vehicleReturn.findUnique({
    where: { id },
    select: { vehicleId: true }
  });
  if (!vehicleReturn) throw new Error("Return record not found");

  await prisma.vehicleReturn.delete({ where: { id } });
  revalidatePath("/operations/vehicle-stock");
  revalidatePath(`/operations/vehicle-stock?vehicleId=${vehicleReturn.vehicleId}`);
  revalidatePath("/stock");
  revalidatePath("/sales-reps");
  revalidatePath("/suppliers", "layout");
  redirect(redirectTo);
}

export async function deleteInvoiceAction(formData: FormData) {
  const invoiceId = String(formData.get("invoiceId"));
  const shopId = await prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        payments: true,
        allocations: true,
        items: { select: { productId: true, quantity: true, freeQuantity: true } }
      }
    });
    if (!invoice) throw new Error("Invoice not found");
    if (invoice.payments.length > 0 || invoice.allocations.length > 0) throw new Error("Invoices with payments cannot be deleted");
    if (invoice.invoiceType === "sale") {
      await adjustRepAllocatedStockForInvoice(tx, invoice.vehicleId, invoice.items, "restore");
    }
    await tx.invoice.delete({ where: { id: invoiceId } });
    return invoice.shopId;
  });
  revalidatePath("/invoices");
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath("/operations/vehicle-stock");
  revalidatePath("/stock");
  revalidatePath("/sales-reps");
  revalidatePath("/suppliers", "layout");
  revalidatePath("/products");
  revalidatePath("/reports");
  revalidatePath("/reports/daily");
  revalidatePath("/reports/monthly");
  revalidatePath(`/shops/${shopId}`);
  redirect(`/shops/${shopId}`);
}

export async function createPaymentAction(formData: FormData) {
  const data = paymentSchema.parse(Object.fromEntries(formData));
  const manualAllocations = getManualPaymentAllocations(formData);
  const selectedInvoiceIds = getSelectedInvoiceIds(formData);
  const affectedInvoiceIds = await prisma.$transaction(async (tx) => {
    if (manualAllocations.length > 0) {
      const allocationTotal = manualAllocations.reduce((sum, allocation) => sum + allocation.amount, 0);
      if (allocationTotal > data.amount) {
        throw new Error("Allocated invoice amounts cannot be more than the payment amount");
      }

      for (const allocation of manualAllocations) {
        const invoice = await tx.invoice.findUnique({
          where: { id: allocation.invoiceId },
          select: { id: true, shopId: true, totalAmount: true }
        });
        if (!invoice || invoice.shopId !== data.shopId) throw new Error("Selected invoice does not belong to this shop");

        const remainingInvoiceAmount = await getInvoiceUnallocatedAmount(tx, allocation.invoiceId);
        if (allocation.amount > remainingInvoiceAmount) {
          throw new Error("Allocated amount is more than the invoice remaining balance");
        }
      }
    }

    const payment = await tx.payment.create({
      data: {
        shopId: data.shopId,
        invoiceId: data.invoiceId,
        paymentDate: dateInputToDate(data.paymentDate),
        amount: new Prisma.Decimal(data.amount),
        method: data.method as PaymentMethod,
        bankName: data.method !== "cash" ? data.bankName : null,
        chequeNumber: data.method === "cheque" ? data.chequeNumber : null,
        chequeDate: data.method === "cheque" && data.chequeDate ? dateInputToDate(data.chequeDate) : null,
        chequeStatus: data.method === "cheque" ? data.chequeStatus ?? "pending" : null,
        notes: data.notes
      }
    });

    if (manualAllocations.length > 0) {
      for (const allocation of manualAllocations) {
        await tx.paymentAllocation.create({
          data: {
            paymentId: payment.id,
            invoiceId: allocation.invoiceId,
            amount: new Prisma.Decimal(allocation.amount)
          }
        });
      }
      return new Set(manualAllocations.map((allocation) => allocation.invoiceId));
    }

    return reallocatePayment(tx, payment.id, data.invoiceId, selectedInvoiceIds);
  });
  await refreshInvoices(affectedInvoiceIds);
  revalidatePath(`/shops/${data.shopId}`);
  revalidatePath("/invoices");
  revalidatePath("/payments");
  for (const invoiceId of affectedInvoiceIds) revalidatePath(`/invoices/${invoiceId}`);
}

export async function createPaymentFormAction(_previousState: ActionState, formData: FormData): Promise<ActionState> {
  return runActionWithInlineError(createPaymentAction, formData, "Unable to save payment.");
}

export async function updatePaymentAction(formData: FormData) {
  const id = String(formData.get("paymentId"));
  const existing = await prisma.payment.findUnique({ where: { id }, include: { allocations: true } });
  if (!existing) throw new Error("Payment not found");
  const data = paymentSchema.parse({
    ...Object.fromEntries(formData),
    shopId: existing.shopId,
    invoiceId: existing.invoiceId
  });
  const affectedInvoiceIds = await prisma.$transaction(async (tx) => {
    await tx.payment.update({
      where: { id },
      data: {
        paymentDate: dateInputToDate(data.paymentDate),
        amount: new Prisma.Decimal(data.amount),
        method: data.method as PaymentMethod,
        bankName: data.method !== "cash" ? data.bankName : null,
        chequeNumber: data.method === "cheque" ? data.chequeNumber : null,
        chequeDate: data.method === "cheque" && data.chequeDate ? dateInputToDate(data.chequeDate) : null,
        chequeStatus: data.method === "cheque" ? data.chequeStatus ?? "pending" : null,
        notes: data.notes
      }
    });

    return reallocatePayment(tx, id, existing.invoiceId);
  });
  await refreshInvoices(affectedInvoiceIds);
  revalidatePath(`/shops/${existing.shopId}`);
  revalidatePath("/invoices");
  revalidatePath("/payments");
  for (const invoiceId of affectedInvoiceIds) revalidatePath(`/invoices/${invoiceId}`);
}

export async function updatePaymentFormAction(_previousState: ActionState, formData: FormData): Promise<ActionState> {
  return runActionWithInlineError(updatePaymentAction, formData, "Unable to update payment.");
}

export async function deletePaymentAction(formData: FormData) {
  const id = String(formData.get("paymentId"));
  const existing = await prisma.payment.findUnique({ where: { id }, include: { allocations: true } });
  if (!existing) throw new Error("Payment not found");
  const affectedInvoiceIds = [
    ...existing.allocations.map((allocation) => allocation.invoiceId),
    ...(existing.invoiceId ? [existing.invoiceId] : [])
  ];
  const payment = await prisma.payment.delete({ where: { id } });
  await refreshInvoices(affectedInvoiceIds);
  revalidatePath(`/shops/${payment.shopId}`);
  revalidatePath("/invoices");
  revalidatePath("/payments");
  for (const invoiceId of affectedInvoiceIds) revalidatePath(`/invoices/${invoiceId}`);
}

export async function clearChequeAction(formData: FormData) {
  const id = String(formData.get("paymentId"));
  const existing = await prisma.payment.findUnique({ where: { id } });
  if (!existing) throw new Error("Payment not found");
  const affectedInvoiceIds = await prisma.$transaction(async (tx) => {
    await tx.payment.update({
      where: { id },
      data: { chequeStatus: "cleared" }
    });

    return reallocatePayment(tx, id, existing.invoiceId);
  });
  await refreshInvoices(affectedInvoiceIds);
  revalidatePath(`/shops/${existing.shopId}`);
  revalidatePath("/invoices");
  revalidatePath("/payments");
  revalidatePath("/");
  for (const invoiceId of affectedInvoiceIds) revalidatePath(`/invoices/${invoiceId}`);
}

export type ChequeSearchResult = {
  id: string;
  chequeNumber: string;
  bankName: string | null;
  shopId: string;
  shopName: string;
  amount: number;
  paymentDate: string;
  chequeDate: string | null;
  chequeStatus: "pending" | "cleared" | null;
  allocations: {
    invoiceId: string;
    label: string;
  }[];
};

export async function searchChequesAction(query: string): Promise<ChequeSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed || trimmed.length < 1) {
    return [];
  }

  const num = Number(trimmed.replace(/,/g, ""));
  const isNum = !isNaN(num) && num > 0;
  const lower = trimmed.toLowerCase();
  const isPendingQuery = lower === "pending";
  const isClearedQuery = lower === "cleared";

  const orConditions: Prisma.PaymentWhereInput[] = [
    { chequeNumber: { contains: trimmed, mode: "insensitive" } },
    { bankName: { contains: trimmed, mode: "insensitive" } },
    { shop: { name: { contains: trimmed, mode: "insensitive" } } }
  ];

  if (isNum) {
    orConditions.push({ amount: new Prisma.Decimal(num) });
  }

  if (isPendingQuery) {
    orConditions.push({ chequeStatus: "pending" });
  } else if (isClearedQuery) {
    orConditions.push({ chequeStatus: "cleared" });
  }

  const cheques = await prisma.payment.findMany({
    where: {
      method: PaymentMethod.cheque,
      OR: orConditions
    },
    include: {
      shop: { select: { id: true, name: true } },
      allocations: {
        include: {
          invoice: {
            select: { id: true, invoiceType: true, invoiceDate: true, referenceNumber: true }
          }
        }
      }
    },
    orderBy: [
      { paymentDate: "desc" },
      { createdAt: "desc" }
    ],
    take: 25
  });

  return cheques.map((c) => ({
    id: c.id,
    chequeNumber: c.chequeNumber ?? "-",
    bankName: c.bankName,
    shopId: c.shop.id,
    shopName: c.shop.name,
    amount: Number(c.amount),
    paymentDate: c.paymentDate.toISOString(),
    chequeDate: c.chequeDate ? c.chequeDate.toISOString() : null,
    chequeStatus: c.chequeStatus,
    allocations: c.allocations.map((a) => ({
      invoiceId: a.invoiceId,
      label:
        a.invoice.invoiceType === "opening"
          ? a.invoice.referenceNumber
            ? `Old invoice ${a.invoice.referenceNumber}`
            : `Old invoice ${displayDate(a.invoice.invoiceDate)}`
          : `Invoice ${displayDate(a.invoice.invoiceDate)}`
    }))
  }));
}

export async function markInvoicePaidAction(formData: FormData) {
  const invoiceId = String(formData.get("invoiceId"));
  const invoice = await prisma.invoice.findUnique({ where: { id: invoiceId } });
  if (!invoice) throw new Error("Invoice not found");

  const paid = await getInvoicePaidAmount(invoiceId);
  const remaining = Math.max(0, Number(invoice.totalAmount) - paid);
  if (remaining > 0) {
    const affectedInvoiceIds = await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          shopId: invoice.shopId,
          invoiceId,
          amount: new Prisma.Decimal(remaining),
          method: "cash",
          paymentDate: startOfToday()
        }
      });

      return reallocatePayment(tx, payment.id, invoiceId);
    });
    await refreshInvoices(affectedInvoiceIds);
  }
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath(`/shops/${invoice.shopId}`);
}
