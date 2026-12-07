import { percentBps } from './money';

export type ProductScope = 'UNIT' | 'SPAREPART' | 'AKSESORIS';
export type DiscountScope = 'ALL' | 'UNIT' | 'SPAREPART' | 'SPAREPART_AKSESORIS';

export interface CustomerCategoryRule {
  code: string;
  name: string;
  kind: 'RETAIL' | 'LOYALTY' | 'COMMUNITY' | 'SEGMENT' | 'B2B' | 'BATCH' | 'INTERNAL';
  baseDiscountBps: number;
  scope: DiscountScope;
  creditTermDays: number;
  creditLimit: number;
}

export interface BatchDiscountTierRule {
  id?: number;
  name: string;
  scope: 'UNIT' | 'SPAREPART_AKSESORIS';
  minQty: number;
  bps: number;
  appliesToCategoryCodes: string[] | null; // null means all customer categories
}

export interface PricingRules {
  customerCategories: CustomerCategoryRule[];
  batchTiers: BatchDiscountTierRule[];
  maxManualDiscountBps: number; // default 500 (5%)
}

export interface CartLineInput {
  productId?: number;
  sku: string;
  name?: string;
  productCategory: ProductScope;
  unitPrice: number;
  buyPrice: number;
  qty: number;
}

export interface PriceCartInput {
  lines: CartLineInput[];
  customerCategoryCode: string;
  manualDiscount?: number;
  ppnBps: number;
  override?: { by: string };
}

export interface PricedLine extends CartLineInput {
  lineSubtotal: number;
  discountBps: number;
  autoDiscountAmount: number;
  manualDiscountShare: number;
  discountAmount: number;
  discountSource: 'KATEGORI' | 'BATCH' | null;
  lineTotal: number;
  belowCost: boolean;
}

export interface PricedCart {
  lines: PricedLine[];
  subtotal: number;
  autoDiscountTotal: number;
  manualDiscountApplied: number;
  discountTotal: number;
  taxable: number;
  ppn: number;
  total: number;
  warnings: ('BELOW_COST' | 'MANUAL_OVER_LIMIT')[];
}

export const DEFAULT_PRICING_RULES: PricingRules = {
  maxManualDiscountBps: 500,
  customerCategories: [
    { code: 'UMUM', name: 'Umum (Walk-in)', kind: 'RETAIL', baseDiscountBps: 0, scope: 'ALL', creditTermDays: 0, creditLimit: 0 },
    { code: 'MEMBER', name: 'Member Baru', kind: 'LOYALTY', baseDiscountBps: 200, scope: 'ALL', creditTermDays: 0, creditLimit: 0 },
    { code: 'SILVER', name: 'Member Silver', kind: 'LOYALTY', baseDiscountBps: 300, scope: 'ALL', creditTermDays: 0, creditLimit: 0 },
    { code: 'GOLD', name: 'Member Gold', kind: 'LOYALTY', baseDiscountBps: 500, scope: 'ALL', creditTermDays: 0, creditLimit: 0 },
    { code: 'PLATINUM', name: 'Member Platinum', kind: 'LOYALTY', baseDiscountBps: 700, scope: 'ALL', creditTermDays: 0, creditLimit: 0 },
    { code: 'KOMUNITAS', name: 'Klub / Komunitas Sepeda', kind: 'COMMUNITY', baseDiscountBps: 500, scope: 'ALL', creditTermDays: 0, creditLimit: 0 },
    { code: 'PELAJAR', name: 'Pelajar / Mahasiswa', kind: 'SEGMENT', baseDiscountBps: 300, scope: 'SPAREPART_AKSESORIS', creditTermDays: 0, creditLimit: 0 },
    { code: 'BENGKEL', name: 'Mitra Bengkel / Mekanik', kind: 'B2B', baseDiscountBps: 1000, scope: 'SPAREPART', creditTermDays: 14, creditLimit: 10_000_000 },
    { code: 'RESELLER', name: 'Reseller / Dealer', kind: 'BATCH', baseDiscountBps: 0, scope: 'ALL', creditTermDays: 30, creditLimit: 25_000_000 },
    { code: 'INSTANSI', name: 'Instansi / Korporat / Sekolah', kind: 'B2B', baseDiscountBps: 600, scope: 'ALL', creditTermDays: 30, creditLimit: 50_000_000 },
    { code: 'KARYAWAN', name: 'Karyawan', kind: 'INTERNAL', baseDiscountBps: 1000, scope: 'ALL', creditTermDays: 0, creditLimit: 0 },
  ],
  batchTiers: [
    { name: 'Unit 5-9', scope: 'UNIT', minQty: 5, bps: 500, appliesToCategoryCodes: ['RESELLER', 'INSTANSI'] },
    { name: 'Unit 10-24', scope: 'UNIT', minQty: 10, bps: 800, appliesToCategoryCodes: ['RESELLER', 'INSTANSI'] },
    { name: 'Unit >= 25', scope: 'UNIT', minQty: 25, bps: 1200, appliesToCategoryCodes: ['RESELLER', 'INSTANSI'] },
    { name: 'Part/Aks >= 6', scope: 'SPAREPART_AKSESORIS', minQty: 6, bps: 300, appliesToCategoryCodes: null },
    { name: 'Part/Aks >= 12', scope: 'SPAREPART_AKSESORIS', minQty: 12, bps: 600, appliesToCategoryCodes: null },
    { name: 'Part/Aks >= 24', scope: 'SPAREPART_AKSESORIS', minQty: 24, bps: 1000, appliesToCategoryCodes: null },
  ],
};

function matchesDiscountScope(productScope: ProductScope, ruleScope: DiscountScope): boolean {
  if (ruleScope === 'ALL') return true;
  if (ruleScope === 'UNIT') return productScope === 'UNIT';
  if (ruleScope === 'SPAREPART') return productScope === 'SPAREPART';
  if (ruleScope === 'SPAREPART_AKSESORIS') {
    return productScope === 'SPAREPART' || productScope === 'AKSESORIS';
  }
  return false;
}

export function priceCart(input: PriceCartInput, rules: PricingRules = DEFAULT_PRICING_RULES): PricedCart {
  const warnings = new Set<'BELOW_COST' | 'MANUAL_OVER_LIMIT'>();
  const catRule =
    rules.customerCategories.find((c) => c.code === input.customerCategoryCode) ??
    rules.customerCategories.find((c) => c.code === 'UMUM') ??
    DEFAULT_PRICING_RULES.customerCategories[0];

  const baseLines = input.lines.map((line) => {
    const qty = Math.max(0, Math.round(line.qty));
    const unitPrice = Math.max(0, Math.round(line.unitPrice));
    const buyPrice = Math.max(0, Math.round(line.buyPrice));
    const lineSubtotal = unitPrice * qty;

    const categoryBps = matchesDiscountScope(line.productCategory, catRule.scope)
      ? catRule.baseDiscountBps
      : 0;

    // Best matching batch tier for this line
    let batchBps = 0;
    for (const tier of rules.batchTiers) {
      if (!matchesDiscountScope(line.productCategory, tier.scope)) continue;
      if (tier.appliesToCategoryCodes && !tier.appliesToCategoryCodes.includes(catRule.code)) {
        continue;
      }
      if (qty >= tier.minQty && tier.bps > batchBps) {
        batchBps = tier.bps;
      }
    }

    // Non-stacking: take the larger discount per line
    let discountBps = 0;
    let discountSource: 'KATEGORI' | 'BATCH' | null = null;
    if (batchBps > categoryBps && batchBps > 0) {
      discountBps = batchBps;
      discountSource = 'BATCH';
    } else if (categoryBps > 0) {
      discountBps = categoryBps;
      discountSource = 'KATEGORI';
    }

    const autoDiscountAmount = percentBps(lineSubtotal, discountBps);

    return {
      ...line,
      qty,
      unitPrice,
      buyPrice,
      lineSubtotal,
      discountBps,
      autoDiscountAmount,
      manualDiscountShare: 0,
      discountAmount: autoDiscountAmount,
      discountSource,
      lineTotal: Math.max(0, lineSubtotal - autoDiscountAmount),
      belowCost: false,
    };
  });

  const subtotal = baseLines.reduce((sum, l) => sum + l.lineSubtotal, 0);
  const rawManual = Math.max(0, Math.round(input.manualDiscount ?? 0));
  const maxManualAllowed = percentBps(subtotal, rules.maxManualDiscountBps);

  if (rawManual > maxManualAllowed && rawManual > 0) {
    warnings.add('MANUAL_OVER_LIMIT');
  }

  // Allocate manual discount proportionally across lines based on remaining amount after auto discount
  const remainingTotal = baseLines.reduce((sum, l) => sum + l.lineTotal, 0);
  const requestedManual = Math.min(rawManual, remainingTotal);

  if (requestedManual > 0 && remainingTotal > 0) {
    let allocated = 0;
    let largestIdx = 0;
    let largestVal = -1;

    baseLines.forEach((l, idx) => {
      if (l.lineTotal > largestVal) {
        largestVal = l.lineTotal;
        largestIdx = idx;
      }
      const share = Math.floor((requestedManual * l.lineTotal) / remainingTotal);
      l.manualDiscountShare = share;
      allocated += share;
    });

    const remainder = requestedManual - allocated;
    if (remainder > 0 && baseLines[largestIdx]) {
      baseLines[largestIdx].manualDiscountShare += remainder;
    }
  }

  // Apply floor-price (buyPrice * qty) enforcement unless Owner override is active
  const hasOverride = Boolean(input.override?.by);

  for (const l of baseLines) {
    const floorTotal = l.buyPrice * l.qty;
    const totalLineDiscount = l.autoDiscountAmount + l.manualDiscountShare;
    const proposedTotal = Math.max(0, l.lineSubtotal - totalLineDiscount);

    if (l.qty > 0 && proposedTotal < floorTotal) {
      warnings.add('BELOW_COST');
      l.belowCost = true;
      if (!hasOverride) {
        const maxAllowedDiscount = Math.max(0, l.lineSubtotal - floorTotal);
        l.discountAmount = Math.min(totalLineDiscount, maxAllowedDiscount);
        l.lineTotal = l.lineSubtotal - l.discountAmount;
      } else {
        l.discountAmount = totalLineDiscount;
        l.lineTotal = proposedTotal;
      }
    } else {
      l.discountAmount = totalLineDiscount;
      l.lineTotal = proposedTotal;
    }
  }

  const discountTotal = baseLines.reduce((sum, l) => sum + l.discountAmount, 0);
  const autoDiscountTotal = baseLines.reduce((sum, l) => sum + l.autoDiscountAmount, 0);
  const manualDiscountApplied = Math.max(0, discountTotal - autoDiscountTotal);
  const taxable = Math.max(0, subtotal - discountTotal);
  const ppn = percentBps(taxable, input.ppnBps);
  const total = Math.max(0, taxable + ppn);

  return {
    lines: baseLines,
    subtotal,
    autoDiscountTotal,
    manualDiscountApplied,
    discountTotal,
    taxable,
    ppn,
    total,
    warnings: Array.from(warnings),
  };
}
