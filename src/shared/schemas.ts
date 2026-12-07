import { z } from 'zod';

const SAFE_IMAGE_URL_REGEX =
  /^(?:\/(?:images|assets)\/[a-zA-Z0-9._/-]+|https?:\/\/[^\s]+|data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+)$/i;

export const productInputSchema = z.object({
  sku: z.string().trim().min(2).max(40),
  barcode: z.string().trim().max(40).optional().nullable(),
  name: z.string().trim().min(2).max(120),
  categoryCode: z.string().trim().min(2).max(40),
  buyPrice: z.number().int().min(0),
  sellPrice: z.number().int().min(0),
  minStock: z.number().int().min(0),
  initialStock: z.number().int().min(0).optional(),
  imageUrl: z
    .string()
    .trim()
    .max(750_000, 'Ukuran foto terlalu besar (maksimal ~500 KB setelah kompresi).')
    .refine((val) => val === '' || SAFE_IMAGE_URL_REGEX.test(val), 'Format foto atau URL gambar tidak valid.')
    .optional()
    .nullable(),
  active: z.boolean().optional(),
});

export const stockMovementInputSchema = z.object({
  productId: z.number().int().positive(),
  qty: z.number().int().refine((v) => v !== 0, 'Jumlah harus tidak nol'),
  type: z.enum(['PURCHASE_IN', 'ADJUSTMENT']),
  note: z.string().trim().max(250).optional(),
});

export const opnameLineInputSchema = z.object({
  productId: z.number().int().positive(),
  physicalQty: z.number().int().min(0),
  note: z.string().trim().max(250).optional(),
});

export const supplierInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  categoryDesc: z.string().trim().max(200).optional(),
  picName: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(6).max(30),
  termDays: z.number().int().min(0).max(180),
  active: z.boolean().optional(),
});

export const purchaseOrderInputSchema = z.object({
  supplierId: z.number().int().positive(),
  note: z.string().trim().max(250).optional(),
  lines: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        qtyOrdered: z.number().int().positive(),
        buyPrice: z.number().int().min(0),
      }),
    )
    .min(1),
});

export const receivePoInputSchema = z.object({
  updateBuyPrice: z.boolean().optional(),
  lines: z
    .array(
      z.object({
        lineId: z.number().int().positive(),
        qtyReceived: z.number().int().min(0),
        buyPrice: z.number().int().min(0),
      }),
    )
    .min(1),
});

export const customerInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(6).max(30),
  code: z.string().trim().max(40).optional().nullable(),
  categoryCode: z.string().trim().min(2).max(30),
  creditLimitOverride: z.number().int().min(0).optional().nullable(),
});

export const createSaleInputSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(100),
  customerId: z.number().int().positive().optional().nullable(),
  lines: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        qty: z.number().int().positive(),
      }),
    )
    .min(1),
  manualDiscount: z.number().int().min(0).default(0),
  payments: z
    .array(
      z.object({
        method: z.enum(['TUNAI', 'QRIS', 'TRANSFER', 'KARTU']),
        amount: z.number().int().min(0),
        reference: z.string().trim().max(100).optional(),
      }),
    )
    .default([]),
  allowCredit: z.boolean().optional(),
  supervisorPin: z.string().trim().max(20).optional(),
  heldId: z.number().int().positive().optional(),
});

export const financeEntryInputSchema = z.object({
  entryDate: z.string().trim().optional(),
  type: z.enum(['PEMASUKAN', 'PENGELUARAN']),
  category: z.string().trim().min(2).max(80),
  account: z.enum(['KAS', 'BANK', 'QRIS']),
  amount: z.number().int().positive(),
  description: z.string().trim().min(2).max(250),
});

export const settlementInputSchema = z.object({
  kind: z.enum(['PIUTANG', 'HUTANG']),
  id: z.number().int().positive(),
  amount: z.number().int().positive(),
  account: z.enum(['KAS', 'BANK', 'QRIS']),
  note: z.string().trim().max(200).optional(),
});

export const settingsUpdateSchema = z.object({
  storeName: z.string().trim().min(2).max(120),
  address: z.string().trim().min(2).max(200),
  phone: z.string().trim().min(4).max(40),
  ppnBps: z.number().int().min(0).max(5000),
  maxManualDiscountBps: z.number().int().min(0).max(5000),
  timezone: z.string().trim().min(3).max(60),
});
