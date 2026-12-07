# Toko Sumber Bahagia Admin (POS + Stok + Keuangan) Implementation Plan (PERN)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Membangun web admin toko sepeda (POS kasir, produk, stok, supplier, pelanggan berkategori dengan diskon, keuangan, laporan) yang persis mengikuti 5 layar desain Stitch (Dashboard, Kasir, Stok, Keuangan, Kasir mobile).

**Architecture:** Monorepo pnpm dengan tiga paket: `apps/web` (React SPA, Vite), `apps/api` (Express + tRPC + Prisma + PostgreSQL), dan `packages/shared` (skema Zod, utilitas uang/waktu, mesin harga). Server adalah **otoritas**: web hanya memakai mesin harga yang sama dari `shared` untuk pratinjau keranjang, lalu server menghitung ulang saat transaksi. Logika bisnis (stok, jurnal keuangan, penjualan) ada di `apps/api/src/domain/*` sebagai service transaksional yang dites tanpa UI. Stok dan keuangan adalah **ledger append-only** (tidak ada UPDATE angka langsung), saldo diturunkan dari ledger.

**Tech Stack:**
- Frontend: React 19, Vite, TypeScript strict, React Router 7, TanStack Query (state server), tRPC client, React Hook Form + Zod, Tailwind CSS + shadcn/ui, Recharts, TanStack Table.
- Backend: Node 22, Express 5, tRPC v11 (adapter Express), Prisma, PostgreSQL 16, argon2, pg-boss (job terjadwal), pino + pino-http (log), `helmet`, `cors` (origin dibatasi), `cookie-parser`, `express-rate-limit`.
- Kualitas dan operasi: Vitest + Testing Library, Playwright, Sentry, pnpm workspaces, Docker Compose, Caddy, GitHub Actions.

**Spec:** Tidak ada dokumen spec terpisah. Sumber spesifikasi: (1) 5 screenshot desain Stitch dari pengguna, (2) bagian "Keputusan Produk" di bawah. Angka diskon di bagian itu dipakai apa adanya selama development; konfirmasi Owner dibutuhkan sebelum go-live (Task 27).

## Global Constraints

- Nama toko (final): **"Toko Sumber Bahagia"**; tetap dibaca dari `Setting.storeName`, tidak di-hardcode.
- Mesin harga hanya ada di satu tempat (`packages/shared/src/pricing`). Web memakainya untuk pratinjau, server **selalu menghitung ulang** dan mengabaikan angka dari klien.
- Kontrak API bertipe end-to-end lewat tRPC (`AppRouter`); skema input/output ditulis sekali dengan Zod di `packages/shared`. Webhook pihak ketiga (fase lanjutan) memakai rute Express biasa.
- Sesi memakai cookie httpOnly + Secure + SameSite=Lax; token tidak disimpan di `localStorage`.
- Penjualan tidak berjalan offline (menjaga akurasi stok).
- Semua uang disimpan sebagai **integer Rupiah** (`Int`/`BigInt`), tidak pernah `float`. Format tampilan: `Rp 1.250.000`.
- Timezone bisnis: **Asia/Jakarta (WIB, UTC+7)**. DB menyimpan UTC; "Hari Ini" = 00:00 sampai 23:59 WIB.
- Semua teks UI **Bahasa Indonesia**. Kode, nama tabel, nama fungsi: Inggris.
- PPN default **11%** (`ppnBps = 1100`), dihitung atas `(subtotal − diskon)`, dibulatkan half-up ke Rupiah. Nilai harus bisa diubah di Setting (konfirmasi tarif ke akuntan).
- Format invoice: `INV-{tahun}-{urutan}` (contoh `INV-2026-844`), urutan per tahun, tanpa celah akibat race.
- Tema: sidebar hijau tua, aksen utama hijau tua, aksen pink/magenta untuk tombol "Bayar" dan badge peringatan (ambil nilai warna persis dari desain, simpan sebagai design token, bukan nilai tersebar).
- Stok tidak boleh negatif. Produk dengan riwayat transaksi tidak boleh dihapus permanen (soft delete).
- Setiap perubahan data sensitif (harga, stok, diskon, void, retur, kas) tercatat di `AuditLog` dengan user, waktu, nilai lama/baru.
- Coverage unit test untuk `apps/api/src/domain/**` dan `packages/shared/src/**` minimal 90%.

## Keputusan Produk (nilai default; menunggu konfirmasi Owner, dipakai apa adanya selama development)

### Kategori pelanggan & diskon (default seed, semua dapat diubah admin tanpa deploy)

| Kode | Nama | Jenis | Diskon default | Syarat / catatan |
|---|---|---|---|---|
| `UMUM` | Umum (Walk-in) | Retail | 0% | Tanpa data pelanggan |
| `MEMBER` | Member Baru | Loyalitas | 2% | Daftar gratis (nama + HP) |
| `SILVER` | Member Silver | Loyalitas | 3% | Total belanja 12 bulan ≥ Rp 10 jt **atau** ≥ 5 transaksi |
| `GOLD` | Member Gold | Loyalitas | 5% | Total belanja 12 bulan ≥ Rp 30 jt |
| `PLATINUM` | Member Platinum | Loyalitas | 7% | Total belanja 12 bulan ≥ Rp 75 jt |
| `KOMUNITAS` | Klub / Komunitas Sepeda | Komunitas | 5% | Anggota terverifikasi, punya kode komunitas |
| `PELAJAR` | Pelajar / Mahasiswa | Segmen | 3% | Hanya aksesoris & sparepart (bukan unit sepeda); verifikasi kartu |
| `BENGKEL` | Mitra Bengkel / Mekanik | B2B | 10% | Hanya sparepart; boleh termin 14 hari |
| `RESELLER` | Reseller / Dealer | Batch | Tier batch (lihat bawah) | Boleh termin 30 hari |
| `INSTANSI` | Instansi / Korporat / Sekolah | B2B | 6% + tier batch | Faktur + PPN, termin 30 hari |
| `KARYAWAN` | Karyawan | Internal | 10% | Tidak digabung promo, batas belanja per bulan |

**Diskon batch (volume), per baris produk:**
- Unit sepeda, qty per transaksi: 5–9 → 5%; 10–24 → 8%; ≥ 25 → 12%. Berlaku untuk `RESELLER` dan `INSTANSI`.
- Sparepart & aksesoris, qty per baris: ≥ 6 → 3%; ≥ 12 → 6%; ≥ 24 → 10%. Berlaku untuk semua kategori pelanggan.

**Aturan penggabungan diskon (default):**
1. Diskon kategori pelanggan dan diskon batch **tidak ditumpuk**: sistem mengambil yang **terbesar** per baris.
2. Diskon manual (Rp) oleh kasir maksimal 5% dari subtotal; di atas itu perlu PIN supervisor.
3. **Harga lantai:** harga setelah diskon per unit tidak boleh di bawah harga beli. Pelanggaran → status `BELOW_COST`, hanya bisa lanjut dengan override Owner.
4. Kenaikan tier loyalitas otomatis dievaluasi harian (job malam), penurunan tier hanya di awal bulan.

### Peran

`OWNER` (semua), `ADMIN` (master data, laporan), `KASIR` (POS, lihat stok), `GUDANG` (stok, PO, opname), `KEUANGAN` (keuangan, laporan).

## Review Focus

Input/kondisi yang diimplikasikan desain tetapi tidak tercakup tugas langsung; tiap baris punya tes di tugas pemilik.

1. Dua kasir menjual **unit terakhir** bersamaan → tepat satu berhasil, yang lain dapat pesan "stok tidak cukup" (Task 13).
2. Tombol "Bayar" diklik dua kali / koneksi putus lalu retry → hanya satu invoice terbit (idempotency key, Task 13).
3. Transaksi pukul 00:30 WIB (17:30 UTC hari sebelumnya) masuk ke "Hari Ini" yang benar, bukan kemarin (Task 2 dan Task 20).
4. Kombinasi diskon yang menembus harga beli atau menghasilkan total negatif (Task 11).
5. Pelanggan naik tier saat keranjang sudah terbuka, atau pelanggan dilepas dari keranjang → harga dihitung ulang (Task 11, Task 14).
6. Void/retur setelah shift ditutup: stok kembali, kas terkoreksi di periode berjalan, laporan lama tidak berubah (Task 23).
7. SKU/barcode duplikat saat impor atau input manual, dan produk yang dihapus tapi punya riwayat (Task 5).

---

## File Structure

```
package.json, pnpm-workspace.yaml, tsconfig.base.json, docker-compose.yml, .github/workflows/ci.yml
packages/shared/src/money.ts          # formatRupiah, percentBps
packages/shared/src/time.ts           # helper WIB
packages/shared/src/pricing/          # priceCart + tipe aturan (dipakai web untuk pratinjau, api sebagai otoritas)
packages/shared/src/schemas/          # skema Zod input/output bersama
apps/api/prisma/schema.prisma, seed.ts
apps/api/src/server.ts                # bootstrap Express, /healthz
apps/api/src/trpc/                    # context, router per modul, pemetaan error
apps/api/src/auth/                    # sesi, rbac.ts
apps/api/src/lib/                     # db, audit, logger, config, export
apps/api/src/jobs/                    # pg-boss: tier-evaluation, notifikasi jatuh tempo
apps/api/src/domain/                  # inventory, sales, purchasing, finance, customers, products, reports, notifications
apps/api/tests/{unit,integration}/
apps/web/src/main.tsx, router.tsx
apps/web/src/routes/                  # dashboard, kasir, produk, stok, supplier, pelanggan, keuangan, laporan, notifikasi, pengaturan, login
apps/web/src/components/              # layout, ui, pos
apps/web/src/lib/                     # trpc.ts, queryClient.ts
apps/web/src/styles/tokens.css
e2e/                                  # Playwright
```

---

# PHASE 0: Fondasi

### Task 1: Scaffold monorepo, tooling, CI

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json` (strict), `docker-compose.yml` (Postgres 16), `.env.example`, `.github/workflows/ci.yml`, `README.md`, `playwright.config.ts`
- Create: `apps/web` (template Vite React TS + Tailwind + shadcn/ui), `apps/api` (Express TS, `tsx watch`), `packages/shared`
- Test: `packages/shared/tests/smoke.test.ts`

**Interfaces:**
- Produces: paket `@sb/shared`, `@sb/api`, `@sb/web`; skrip root `pnpm dev` (web dan api bersamaan), `build`, `test`, `test:e2e`, `lint`, `typecheck`, `db:migrate`, `db:seed`; `prisma` singleton dari `apps/api/src/lib/db.ts`; proxy dev Vite `/trpc` → api.

- [ ] **Step 1:** Inisialisasi workspace, tiga paket, ESLint + Prettier, TS project references.
- [ ] **Step 2:** Tulis `smoke.test.ts` (`expect(1+1).toBe(2)`), jalankan `pnpm test`. Expected: PASS di ketiga paket.
- [ ] **Step 3:** `docker compose up -d db`, lalu `pnpm db:migrate` berhasil dengan skema kosong.
- [ ] **Step 4:** CI menjalankan `lint`, `typecheck`, `test`, `build` pada setiap PR. Expected: CI hijau.
- [ ] **Step 5:** Commit `chore: scaffold monorepo`.

### Task 2: Utilitas uang dan waktu WIB

**Files:**
- Create: `packages/shared/src/money.ts`, `packages/shared/src/time.ts`
- Test: `packages/shared/tests/money.test.ts`, `packages/shared/tests/time.test.ts`

**Interfaces:**
- Produces:
  - `formatRupiah(n: number): string`
  - `percentBps(amount: number, bps: number): number` (half-up)
  - `todayRangeWIB(now: Date): { start: Date; end: Date }` (UTC instants)
  - `formatWIB(d: Date, pattern?: string): string`

- [ ] **Step 1: Write the failing tests**

```ts
// packages/shared/tests/money.test.ts
it('formatRupiah memakai titik ribuan', () => {
  expect(formatRupiah(1_250_000)).toBe('Rp 1.250.000')
  expect(formatRupiah(0)).toBe('Rp 0')
})
it('percentBps membulatkan half-up (angka desain POS)', () => {
  expect(percentBps(7_230_000, 1100)).toBe(795_300)
  expect(percentBps(1_005, 1000)).toBe(101) // 100,5 -> 101
})
// packages/shared/tests/time.test.ts
it('00:30 WIB tanggal 2 Des termasuk hari 2 Des', () => {
  const r = todayRangeWIB(new Date('2026-12-01T17:30:00Z'))
  expect(r.start.toISOString()).toBe('2026-12-01T17:00:00.000Z')
  expect(r.end.toISOString()).toBe('2026-12-02T16:59:59.999Z')
})
```

- [ ] **Step 2:** Run `pnpm --filter @sb/shared test money time`. Expected: FAIL (fungsi belum ada).
- [ ] **Step 3:** Implement keempat fungsi di file di atas. `percentBps` memakai aritmetika integer (`Math.floor((amount*bps + 5000)/10000)`), `todayRangeWIB` menghitung dengan offset tetap +7 jam (WIB tanpa DST).
- [ ] **Step 4:** Run ulang. Expected: PASS.
- [ ] **Step 5:** Commit `feat: money and WIB time utils`.

### Task 3: Design tokens dan AppShell

**Files:**
- Create: `apps/web/src/styles/tokens.css`, `apps/web/src/components/layout/{Sidebar,Topbar,AppShell}.tsx`, `apps/web/src/components/ui/{StatCard,Badge,DataTable}.tsx`
- Test: `e2e/shell.spec.ts`

**Interfaces:**
- Produces: `<AppShell>` adalah layout route React Router yang membungkus semua halaman setelah login (menu mengikuti `user` dari `trpc.auth.me`); `Sidebar` menu sesuai desain: Dashboard, Kasir (POS), Produk, Stok, Supplier, Pelanggan, Notifikasi, Pengaturan; grup "Laporan": Keuangan, Pemasukan & Pengeluaran, Riwayat Transaksi, Laporan Penjualan; tombol Logout.

- [ ] **Step 1:** Ekstrak warna, radius, bayangan dari desain ke `tokens.css`.
- [ ] **Step 2:** E2E `shell.spec.ts`: login dummy, sidebar menampilkan 8 menu + 4 menu laporan, item aktif tersorot, lebar 1440 dan 390 tidak overflow horizontal. Expected awal: FAIL.
- [ ] **Step 3:** Implement komponen; sidebar menu disaring oleh `can(user, 'menu:<nama>')` (placeholder sampai Task 4).
- [ ] **Step 4:** E2E PASS; bandingkan visual dengan screenshot desain.
- [ ] **Step 5:** Commit `feat: app shell and design tokens`.

### Task 3A: Fondasi API server, kontrak tipe, job, dan klien web

**Files:**
- Create: `apps/api/src/server.ts`, `apps/api/src/trpc/{context,router,errors}.ts`, `apps/api/src/lib/{logger,config}.ts`, `apps/api/src/jobs/boss.ts`, `apps/web/src/lib/{trpc,queryClient}.ts`, `apps/web/src/routes/ErrorBoundary.tsx`
- Test: `apps/api/tests/integration/health.test.ts`, `apps/api/tests/unit/errors.test.ts`

**Interfaces:**
- Produces:
  - `export type AppRouter` dari `apps/api/src/trpc/router.ts`, dipakai `apps/web/src/lib/trpc.ts`.
  - `class DomainError extends Error { code: 'INSUFFICIENT_STOCK'|'DUPLICATE_SKU'|'BELOW_COST'|'FORBIDDEN'|'VALIDATION'|'NOT_FOUND' }` dipetakan ke `TRPCError` dengan pesan Indonesia.
  - `registerJob(name: string, cron: string, handler: () => Promise<void>): Promise<void>` (idempoten, zona waktu Asia/Jakarta).
  - `GET /healthz` mengembalikan `{ ok: true, db: true }`.

- [ ] **Step 1: Write the failing tests**
  - `health.test.ts`: `/healthz` 200 dan `db: true`; 101 request/menit dari IP sama → request ke-101 mendapat 429.
  - `errors.test.ts`: `DomainError('INSUFFICIENT_STOCK')` sampai ke klien dengan kode yang sama dan pesan "Stok tidak cukup"; error tak terduga **tidak** membocorkan stack ke klien, tetapi tercatat di log bersama `requestId`; job yang didaftarkan dua kali hanya berjalan sekali.
- [ ] **Step 2:** Run `pnpm --filter @sb/api test`. Expected: FAIL.
- [ ] **Step 3:** Implement server Express + adapter tRPC, pino-http, helmet, cors, express-rate-limit, pg-boss; di web siapkan `QueryClientProvider` dan `trpc` client dengan `credentials: 'include'`.
- [ ] **Step 4:** Run ulang. Expected: PASS; `pnpm dev` menampilkan halaman web yang memanggil `/healthz` lewat tRPC.
- [ ] **Step 5:** Commit `feat: api foundation and typed client`.

---

# PHASE 1: Autentikasi, Peran, Audit

### Task 4: Skema inti, login, RBAC, audit

**Files:**
- Create: `apps/api/prisma/schema.prisma` (User, Role, AuditLog, Setting), `apps/api/src/auth/*`, `apps/api/src/lib/audit.ts`, `apps/web/src/routes/login.tsx`
- Test: `apps/api/tests/unit/rbac.test.ts`, `apps/api/tests/integration/auth.test.ts`

**Interfaces:**
- Produces: `can(user: SessionUser, permission: Permission): boolean`; `writeAudit(tx, { userId, action, entity, entityId, before, after }): Promise<void>`; `verifySupervisorPin(pin: string): Promise<SessionUser | null>`.

- [ ] **Step 1:** Tes `rbac.test.ts`: `KASIR` boleh `sale:create`, **tidak** boleh `product:price:update`, `finance:read`; `OWNER` boleh semua; `GUDANG` boleh `stock:adjust`.
- [ ] **Step 2:** Tes integrasi: login salah 5x → akun terkunci 15 menit; password di-hash argon2; sesi disimpan di tabel `Session`, cookie httpOnly + Secure + SameSite=Lax, kedaluwarsa 12 jam; mutasi dari `Origin` asing ditolak (CSRF); halaman web mengarahkan ke `/login` bila `auth.me` mengembalikan 401.
- [ ] **Step 3:** Implement; seed 1 user `OWNER`.
- [ ] **Step 4:** Semua tes PASS.
- [ ] **Step 5:** Commit `feat: auth, rbac, audit log`.

---

# PHASE 2: Data Master

### Task 5: Kategori produk, Produk, SKU, barcode

**Files:**
- Create: model `ProductCategory`, `Product` (sku unik, barcode unik, `buyPrice`, `sellPrice`, `minStock`, `deletedAt`), halaman `apps/web/src/routes/produk/*`, `apps/api/src/domain/products/*`
- Test: `apps/api/tests/integration/products.test.ts`

**Interfaces:**
- Produces: `createProduct(input: ProductInput, actor): Promise<Product>`, `softDeleteProduct(id, actor)`, `importProductsCsv(file, actor): Promise<ImportReport>`.
- Seed kategori produk: Sepeda Gunung, Sepeda Lipat, Sepeda Road, Sparepart, Aksesoris (sesuai tab POS).

- [ ] **Step 1:** Tes: SKU duplikat ditolak (`DuplicateSkuError`); barcode duplikat ditolak; `sellPrice < buyPrice` menghasilkan peringatan; produk punya riwayat penjualan → `softDeleteProduct` mengisi `deletedAt`, tidak menghapus baris; impor CSV melaporkan baris gagal tanpa membatalkan baris sukses.
- [ ] **Step 2:** Implement CRUD, upload foto (disimpan di object storage / folder volume), pencarian by nama/SKU/barcode.
- [ ] **Step 3:** Perubahan harga tercatat di `AuditLog` (before/after) dan `PriceHistory`.
- [ ] **Step 4:** Tes PASS. Commit `feat: products`.

### Task 6: Supplier

**Files:** model `Supplier` (nama, kontak, termin hari, saldo hutang diturunkan), halaman `supplier/*`, tes `apps/api/tests/integration/suppliers.test.ts`.

- [ ] Tes: supplier punya hutang terbuka tidak bisa dinonaktifkan; CRUD dengan validasi Zod. Implement dan commit `feat: suppliers`.

### Task 7: Kategori pelanggan dan Pelanggan

**Files:**
- Create: model `CustomerCategory` (`code`, `name`, `kind`, `baseDiscountBps`, `scope`, `creditTermDays`, `creditLimit`, `autoUpgradeRule` JSON), `BatchDiscountTier` (`scope`, `minQty`, `bps`, `appliesToCategoryCodes`), `Customer` (`categoryCode`, HP unik, `lifetimeSpend12m`), halaman `pelanggan/*`, seed tabel di bagian "Keputusan Produk".
- Test: `apps/api/tests/integration/customers.test.ts`

**Interfaces:**
- Produces: `evaluateTier(customer: CustomerStats, rules: TierRule[], now: Date): string` (kode kategori) di `apps/api/src/domain/customers/tier.ts`.

- [ ] **Step 1:** Tes `evaluateTier`: belanja 12 bulan Rp 31 jt → `GOLD`; 5 transaksi tapi Rp 4 jt → `SILVER`; kategori manual (`KOMUNITAS`, `BENGKEL`, `RESELLER`, `INSTANSI`, `KARYAWAN`) **tidak pernah** diubah otomatis.
- [ ] **Step 2:** Implement, plus UI pelanggan: filter kategori, riwayat belanja, limit/sisa piutang.
- [ ] **Step 3:** Commit `feat: customers and categories`.

---

# PHASE 3: Stok

### Task 8: Ledger stok

**Files:**
- Create: model `StockMovement` (productId, `qty` bertanda, `type`, `refType`, `refId`, `createdBy`, `createdAt`), `apps/api/src/domain/inventory/stock-ledger.ts`
- Test: `apps/api/tests/integration/stock-ledger.test.ts`

**Interfaces:**
- Produces:
  - `postStockMovement(tx, m: { productId; qty: number; type: 'PURCHASE_IN'|'SALE_OUT'|'RETURN_IN'|'RETURN_OUT'|'ADJUSTMENT'|'OPNAME'; refType?; refId?; actorId }): Promise<void>`
  - `getOnHand(tx, productId): Promise<number>` (SUM ledger, dengan kolom cache `Product.onHand` diperbarui di transaksi yang sama)

- [ ] **Step 1:** Tes: `SALE_OUT` yang membuat on-hand < 0 melempar `InsufficientStockError`; `onHand` cache selalu sama dengan SUM ledger setelah 100 gerakan acak; movement tidak bisa di-UPDATE/DELETE (trigger DB menolak).
- [ ] **Step 2:** Implement dengan `SELECT ... FOR UPDATE` pada baris produk.
- [ ] **Step 3:** Commit `feat: stock ledger`.

### Task 9: Stok opname

**Files:** `apps/api/src/domain/inventory/opname.ts`, model `StockOpname`, `StockOpnameLine`, halaman modal "Stok Opname".

**Interfaces:** `finalizeOpname(opnameId, actor): Promise<{ adjustments: number }>` membuat movement `OPNAME` sebesar selisih (fisik − sistem).

- [ ] Tes: selisih −2 membuat movement −2 dan `AuditLog`; opname yang sudah final tidak bisa difinalkan lagi; hanya `GUDANG/OWNER`. Implement, commit `feat: stock opname`.

### Task 10: Halaman Stok dan peringatan stok menipis

**Files:** `apps/web/src/routes/stok/index.tsx`, `apps/api/src/domain/inventory/status.ts`

**Interfaces:** `stockStatus(onHand: number, minStock: number): 'AMAN'|'MENIPIS'|'HABIS'` (`HABIS` jika 0, `MENIPIS` jika ≤ minStock).

- [ ] Tes `stockStatus` (batas 0, = min, min+1). Kartu ringkasan "Total Item / Stok Menipis / Stok Habis" cocok dengan angka tabel. Tombol "Tambah Stok" membuka form `ADJUSTMENT`/`PURCHASE_IN`. Commit `feat: stock page`.

---

# PHASE 4: Harga dan Diskon

### Task 11: Mesin harga (fungsi murni)

**Files:**
- Create: `packages/shared/src/pricing/price-cart.ts`, `packages/shared/src/pricing/rules.ts` (tipe aturan), `apps/api/src/domain/pricing/load-rules.ts` (memuat aturan dari DB)
- Test: `packages/shared/tests/price-cart.test.ts`

**Interfaces:**
- Produces:

```ts
type CartLine = { sku: string; productCategory: 'UNIT'|'SPAREPART'|'AKSESORIS'; unitPrice: number; buyPrice: number; qty: number }
type PriceInput = { lines: CartLine[]; customerCategoryCode: string; manualDiscount?: number; ppnBps: number; override?: { by: string } }
type PricedCart = {
  lines: (CartLine & { discountAmount: number; discountSource: 'KATEGORI'|'BATCH'|null; lineTotal: number })[]
  subtotal: number; discountTotal: number; taxable: number; ppn: number; total: number
  warnings: ('BELOW_COST'|'MANUAL_OVER_LIMIT')[]
}
priceCart(input: PriceInput, rules: PricingRules): PricedCart
```

- [ ] **Step 1: Write the failing tests**

```ts
it('mereplikasi angka desain POS', () => {
  const r = priceCart({ lines: [
    { sku:'MTB-PLG-006', productCategory:'UNIT', unitPrice:6_850_000, buyPrice:5_600_000, qty:1 },
    { sku:'AKS-PCF-012', productCategory:'AKSESORIS', unitPrice:285_000, buyPrice:195_000, qty:1 },
    { sku:'AKS-CTY-009', productCategory:'AKSESORIS', unitPrice:245_000, buyPrice:150_000, qty:1 },
  ], customerCategoryCode:'UMUM', manualDiscount:150_000, ppnBps:1100 }, defaultRules)
  expect(r.subtotal).toBe(7_380_000)
  expect(r.discountTotal).toBe(150_000)
  expect(r.ppn).toBe(795_300)
  expect(r.total).toBe(8_025_300)
})
it('reseller 10 unit sepeda dapat batch 8%', () => { /* 10 x 4.250.000 -> diskon 3.400.000 */ })
it('tidak menumpuk: GOLD 5% vs batch 8% -> 8%, sumber BATCH', () => {})
it('BENGKEL 10% hanya sparepart, unit sepeda 0%', () => {})
it('PELAJAR tidak berlaku untuk unit sepeda', () => {})
it('diskon menembus harga beli -> warnings berisi BELOW_COST dan harga di-clamp ke harga beli kecuali override', () => {})
it('manual > 5% subtotal -> MANUAL_OVER_LIMIT', () => {})
it('total tidak pernah negatif', () => {})
```

- [ ] **Step 2:** Run `pnpm --filter @sb/shared test price-cart`. Expected: FAIL.
- [ ] **Step 3:** Implement `priceCart`: hitung diskon per baris (max kategori vs batch, hormati `scope`), alokasikan diskon manual proporsional ke baris (sisa pembulatan ke baris terbesar agar jumlah tepat), clamp harga lantai, lalu `ppn = percentBps(taxable, ppnBps)`.
- [ ] **Step 4:** Run ulang. Expected: PASS, coverage file ≥ 90%.
- [ ] **Step 5:** Commit `feat: pricing engine`.

### Task 12: Admin aturan diskon dan job kenaikan tier

**Files:** `apps/web/src/routes/pengaturan/diskon/*`, `apps/api/src/domain/customers/tier-job.ts`, job pg-boss `tier-evaluation` (cron `0 1 * * *` WIB).

- [ ] Tes: perubahan aturan hanya berlaku untuk transaksi **baru** (invoice lama menyimpan snapshot aturan di `Sale.pricingSnapshot`); job harian menaikkan tier, penurunan hanya tanggal 1; job idempoten bila dijalankan 2x. Implement, commit `feat: discount admin and tier job`.

---

# PHASE 5: POS Kasir

### Task 13: Transaksi penjualan atomik

**Files:**
- Create: model `Sale`, `SaleLine`, `Payment`, `InvoiceCounter`; `apps/api/src/domain/sales/create-sale.ts`
- Test: `apps/api/tests/integration/create-sale.test.ts`

**Interfaces:**
- Consumes: `priceCart` (Task 11), `postStockMovement` (Task 8), `postEntry` (Task 17, lewat event interface bila Phase 7 belum selesai: `SalePosted` dipublikasi di `apps/api/src/domain/events.ts`).
- Produces:

```ts
createSale(input: {
  idempotencyKey: string; cashierId: string; shiftId: string
  customerId?: string; lines: { productId: string; qty: number }[]
  manualDiscount?: number; payments: { method: 'TUNAI'|'QRIS'|'TRANSFER'|'KARTU'; amount: number; reference?: string }[]
  supervisorPin?: string
}): Promise<{ saleId: string; invoiceNo: string; changeDue: number }>
```

- [ ] **Step 1: Write the failing tests**

```ts
it('dua penjualan paralel untuk stok 1 -> tepat satu sukses', async () => {
  const results = await Promise.allSettled([createSale(a), createSale(b)])
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  expect(await getOnHand(prisma, productId)).toBe(0)
})
it('idempotencyKey sama dua kali -> satu invoice, hasil sama', async () => {})
it('pembayaran kurang dari total ditolak; tunai lebih menghasilkan changeDue', async () => {})
it('invoice berurutan INV-2026-1, INV-2026-2 tanpa celah pada 20 transaksi paralel', async () => {})
it('BELOW_COST tanpa override Owner ditolak', async () => {})
it('harga dihitung ulang di server, abaikan harga dari klien', async () => {})
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement dalam satu transaksi DB isolasi `SERIALIZABLE` (atau `FOR UPDATE` baris produk berurutan menurut id untuk menghindari deadlock); simpan `pricingSnapshot`.
- [ ] **Step 4:** Run. Expected: PASS. Jalankan 20x untuk memastikan tidak flaky.
- [ ] **Step 5:** Commit `feat: atomic createSale`.

### Task 14: UI Kasir

**Files:** `apps/web/src/routes/kasir/*`, `apps/web/src/components/pos/{ProductGrid,Cart,PaymentPanel,CustomerPicker,BarcodeInput}.tsx`
Tes: `e2e/pos.spec.ts`

- [ ] Fitur: grid produk dengan tab kategori (Semua Produk, Sepeda Gunung, Sepeda Lipat, Sepeda Road, Sparepart, Aksesoris) dan badge stok; pencarian nama/SKU; **scan barcode** (input fokus otomatis, Enter menambah item); keranjang dengan qty +/−; pilih pelanggan (menampilkan kategori + diskon yang berlaku); field diskon manual; ringkasan Subtotal/Diskon/PPN/Total dari `priceCart` (`@sb/shared`) sebagai pratinjau, angka final dari server; metode bayar Tunai/QRIS/Transfer/Kartu, dukung **split payment**; tombol "Bayar" (disable saat proses agar tidak double click); "Tahan Transaksi" (hold) dan buka kembali.
- [ ] E2E: tambah 3 item → total `Rp 8.025.300` seperti desain; ganti pelanggan ke `RESELLER` dengan 10 unit → diskon batch muncul; stok habis menonaktifkan tombol `+`.
- [ ] Commit `feat: POS UI`.

### Task 15: Shift kasir dan struk

**Files:** model `CashShift` (openingCash, closingCash, expectedCash, variance), `apps/web/src/routes/kasir/shift/*`, `apps/web/src/components/pos/Receipt.tsx` (CSS thermal 58/80mm, `window.print()`).

**Interfaces:** `openShift(cashierId, openingCash)`, `closeShift(shiftId, countedCash): Promise<{ expectedCash: number; variance: number }>` (expected = modal awal + penjualan tunai − retur tunai).

- [ ] Tes: tidak bisa membuat sale tanpa shift terbuka; `closeShift` menghitung selisih benar; satu kasir hanya boleh satu shift terbuka. Struk memuat nama toko, invoice, item, diskon, PPN, metode bayar. Commit `feat: shift and receipt`.

---

# PHASE 6: Pembelian / Restock

### Task 16: Purchase Order dan penerimaan barang

**Files:** model `PurchaseOrder`, `PurchaseOrderLine`, `apps/api/src/domain/purchasing/receive-po.ts`, halaman `stok/pembelian/*`.

**Interfaces:** `receivePO(poId, lines: { lineId; qtyReceived; buyPrice }[], actor): Promise<void>` → `PURCHASE_IN` movement + hutang supplier + opsi update `buyPrice` produk (rata-rata tertimbang).

- [ ] Tes: terima sebagian (partial) lalu sisanya; penerimaan melebihi PO ditolak; hutang bertambah sebesar qty × harga; harga beli rata-rata tertimbang benar (contoh: 10 @ 100.000 + 10 @ 120.000 → 110.000). Commit `feat: purchasing`.

---

# PHASE 7: Keuangan

### Task 17: Buku besar keuangan (ledger)

**Files:** model `FinanceEntry` (date, `type: PEMASUKAN|PENGELUARAN`, `category`, `amount`, `refType`, `refId`, `account: KAS|BANK|QRIS`), `apps/api/src/domain/finance/ledger.ts`

**Interfaces:**
- Produces: `postEntry(tx, e: NewFinanceEntry): Promise<void>`; subscriber `SalePosted`/`POReceived`/`SaleVoided` otomatis membuat entri (Penjualan Unit, Penjualan Sparepart, Pembelian Supplier, Retur).
- Kategori pengeluaran seed: Pembelian Supplier, Gaji, Listrik & Internet, Sewa, Servis & Sparepart, Operasional Toko, Lain-lain.

- [ ] Tes: createSale Rp 8.025.300 tunai → satu entri PEMASUKAN + akun KAS; entri tidak bisa diubah/dihapus (koreksi lewat entri pembalik); total pemasukan bulan = SUM transaksi. Commit `feat: finance ledger`.

### Task 18: Piutang dan hutang

**Files:** model `Receivable`, `Payable`, `SettlementPayment`; `apps/api/src/domain/finance/settlement.ts`

**Interfaces:** `createCreditSale` dipicu di `createSale` bila total > pembayaran dan kategori punya `creditTermDays > 0`; `settle(kind: 'PIUTANG'|'HUTANG', id, amount, method, actor)`.

- [ ] Tes: piutang melebihi `creditLimit` ditolak; pelunasan sebagian mengurangi sisa; jatuh tempo terlewat → status `TERLAMBAT` dan muncul di notifikasi. Commit `feat: receivables and payables`.

### Task 19: Halaman Keuangan dan laporan laba rugi

**Files:** `apps/web/src/routes/keuangan/*`, `apps/api/src/domain/finance/reports.ts`

**Interfaces:** `profitLoss(range): { revenue; cogs; grossProfit; expenses; netProfit }` (COGS dari `buyPrice` saat jual, disimpan di `SaleLine.cogsUnit`), `cashFlowByMonth(range)`.

- [ ] Tes dengan dataset kecil: laba bersih = penjualan − HPP − pengeluaran. Kartu "Laba Bersih / Total Pemasukan / Total Pengeluaran / Piutang", grafik "Arus Kas" bar bulanan, tabel catatan dengan filter kategori dan tanggal, tombol "Catat Transaksi". Commit `feat: finance page`.

---

# PHASE 8: Dashboard, Laporan, Notifikasi

### Task 20: Dashboard

**Files:** `apps/web/src/routes/dashboard/index.tsx`, `apps/api/src/domain/reports/dashboard.ts`

**Interfaces:** `dashboardStats(now: Date): { income; incomeYesterday; incomeLastWeek; expense; ...; saleStatusDonut }` memakai `todayRangeWIB`.

- [ ] Tes: transaksi 00:30 WIB tercatat di hari yang benar; persen perubahan vs kemarin (turun/naik arah panah) benar; pembagi nol aman. UI: kartu Pemasukan/Pengeluaran, donut Terjual vs Retur, tabel "Transaksi Terbaru (Live)" (polling 15 detik), "Cek Ketersediaan Produk", grafik Ringkasan Pendapatan dengan periode dan pembanding tahun lalu. Commit `feat: dashboard`.

### Task 21: Laporan penjualan, riwayat transaksi, ekspor

**Files:** `apps/web/src/routes/laporan/*`, `apps/api/src/lib/export/{xlsx,pdf}.ts`

- [ ] Tes: ekspor XLSX total = total layar; filter tanggal/kasir/kategori pelanggan; laporan penjualan per produk, per kategori pelanggan, per kasir. Commit `feat: reports and export`.

### Task 22: Notifikasi

**Files:** model `Notification`, `apps/api/src/domain/notifications/*`

- [ ] Pemicu: stok menipis/habis, piutang jatuh tempo, selisih kas shift, void/retur. Tes: tidak ada notifikasi duplikat untuk kejadian yang sama; titik merah lonceng hilang setelah dibaca. Commit `feat: notifications`.

---

# PHASE 9: Retur, Void, Mobile

### Task 23: Void dan retur

**Files:** `apps/api/src/domain/sales/void-return.ts`, model `SaleReturn`

**Interfaces:** `voidSale(saleId, reason, supervisor)` (hanya shift yang sama masih terbuka), `returnItems(saleId, lines, reason, refundMethod, supervisor)` (retur ke stok atau barang rusak, tidak ke stok).

- [ ] Tes: retur melebihi qty terjual ditolak; setelah shift ditutup hanya retur (bukan void) yang diizinkan; retur menghasilkan `RETURN_IN`, entri keuangan pembalik, nilai diskon dikembalikan proporsional; laporan periode lama tidak berubah. Commit `feat: void and return`.

### Task 24: POS mobile / tablet

- [ ] Layout 390px sesuai desain "Kasir (POS) Mobile": grid 2 kolom, bar bawah (Dashboard, Kasir, Stok, Keuangan), ringkasan keranjang melayang dengan tombol "Bayar". E2E pada viewport 390x844 dan 768x1024. Aplikasi bisa di-install (PWA: manifest + service worker untuk cache shell). Saat offline tombol Bayar nonaktif dengan pesan jelas; retry setelah koneksi pulih memakai `idempotencyKey` yang sama. Commit `feat: responsive POS`.

---

# PHASE 10: Hardening dan Rilis

### Task 25: E2E alur kritis

- [ ] Playwright: (1) buka shift → jual sepeda tunai → struk → tutup shift; (2) reseller beli 10 unit dengan termin → piutang → pelunasan; (3) PO → terima barang → stok naik → hutang; (4) opname → selisih → laporan; (5) retur setelah shift ditutup. Semua hijau di CI.

### Task 26: Keamanan, backup, deploy

- [ ] Rate limit login, CSRF, header keamanan, validasi Zod di semua prosedur tRPC (skema dari `packages/shared`), tes otorisasi per rute (matriks peran × rute). Backup Postgres harian terenkripsi + uji restore terjadwal. Deploy Docker Compose di VPS Indonesia: Caddy (HTTPS otomatis, melayani build statis `apps/web` dan reverse proxy `/trpc` ke `apps/api`), container api, Postgres dengan volume, monitoring error (Sentry) dan uptime. Verifikasi: skrip restore berhasil di lingkungan staging.

### Task 27: Migrasi data, UAT, pelatihan, go-live

- [ ] Impor produk + stok awal via CSV (stok awal = movement `OPNAME` tanggal cutover); uji coba paralel 1 minggu dengan pencatatan lama; checklist UAT bersama kasir, gudang, dan pemilik; pelatihan 2 sesi; rencana rollback (pencatatan lama tetap disimpan 30 hari).

---

## Perkiraan Waktu (1 developer penuh waktu; 2 developer ≈ 60%)

| Phase | Isi | Estimasi |
|---|---|---|
| 0–1 | Fondasi (monorepo, API server), auth | 2,5 minggu |
| 2 | Master data | 1,5 minggu |
| 3 | Stok | 1 minggu |
| 4 | Harga dan diskon | 1 minggu |
| 5 | POS | 2 minggu |
| 6 | Pembelian | 1 minggu |
| 7 | Keuangan | 2 minggu |
| 8 | Dashboard, laporan, notifikasi | 1,5 minggu |
| 9 | Retur, mobile | 1 minggu |
| 10 | Hardening, UAT, go-live | 2 minggu |
| | **Total** | **± 15 minggu** |

MVP yang bisa dipakai jualan (Phase 0–5 + stok masuk dari Task 8): sekitar 9 minggu.

## Di luar lingkup (fase lanjutan)

Modul servis/bengkel (desain keuangan memuat "Servis Tune-up"), integrasi QRIS dinamis (Midtrans/Xendit), toko online, multi-cabang, e-Faktur, printer ESC/POS langsung via WebUSB.

## Self-Review

- **Spec coverage:** semua layar desain terpetakan: Dashboard (T20), Kasir + mobile (T14, T24), Stok (T10), Keuangan (T19), Produk (T5), Supplier (T6), Pelanggan (T7), Notifikasi (T22), Pengaturan (T12), Laporan (T21). Kategori pelanggan dan diskon batch/loyalitas: T7, T11, T12.
- **Type consistency:** `priceCart`/`PricedCart` (T11) dipakai T13 dan T14; `postStockMovement` (T8) dipakai T9, T13, T16, T23; `todayRangeWIB` (T2) dipakai T20; `AppRouter` (T3A) dipakai semua halaman web; `priceCart` dipakai web (pratinjau) dan api (otoritas).
- **Review Focus:** ke-7 butir punya tes di tugas pemilik (T2, T5, T11, T13, T14, T20, T23).
- **Proporsi:** tugas bernilai risiko tinggi (T2, T11, T13) dirinci dengan kode tes; sisanya berisi tanda tangan dan tes kunci. **Sebelum eksekusi tiap phase, buat plan langkah-demi-langkah (TDD) tersendiri untuk phase itu**, karena rencana ini adalah master plan lintas phase.
