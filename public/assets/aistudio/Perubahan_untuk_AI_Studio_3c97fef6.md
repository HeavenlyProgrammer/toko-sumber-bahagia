# Perubahan keamanan dan void: Toko Sumber Bahagia

Terapkan perubahan ini ke project apa adanya. Jangan ubah hal lain. Ada 8 file. Setiap bagian punya "Cari" (kode lama) dan "Ganti dengan" (kode baru).

Tujuan:
1. Token login memakai nilai acak yang disimpan di tabel `sessions`, bukan token bertanda tangan.
2. Setup Owner butuh `SETUP_TOKEN` dari environment server. Tidak ada PIN default.
3. Salah PIN supervisor 5 kali mengunci pengguna selama 15 menit.
4. Void transaksi kredit menghapus piutang dan mengurangi total belanja pelanggan.

---

## 1. `src/server/auth.ts`

### 1a. Ubah tanda tangan `claimInitialOwnerPassword`

Cari:
```ts
export function claimInitialOwnerPassword(password: string, supervisorPin?: string): SessionUser {
```
Ganti dengan:
```ts
export function claimInitialOwnerPassword(password: string, supervisorPin: string): SessionUser {
```

### 1b. PIN tidak punya nilai default

Cari:
```ts
  const pinHash = hashSecret(supervisorPin && supervisorPin.length >= 4 ? supervisorPin : '123456');
```
Ganti dengan:
```ts
  const pinHash = hashSecret(supervisorPin);
```

### 1c. Akun staf bawaan tidak lagi memakai password Owner

Hapus tiga baris ini di dalam `db.transaction` pada fungsi yang sama (komentar dan satu `UPDATE`):
```ts
    // Also initialize seeded staff passwords with the same initial password so all seeded accounts are immediately testable
    db.prepare(`UPDATE users SET password_hash = ? WHERE password_hash IS NULL AND id != ?`).run(pwHash, owner.id);
```

### 1d. Ganti seluruh sistem token

Hapus semua kode dari baris `const revokedTokens = new Set<string>();` sampai tepat sebelum `export function verifySupervisorPin`. Itu mencakup `revokedTokens`, `getSessionSecret`, `SignedSessionPayload`, `signSessionToken`, `verifySignedSessionToken`, `createSession`, `getSessionUser` dan `revokeSession` yang lama.

Gantikan dengan:
```ts
export function createSession(userId: number): { rawToken: string; expiresAt: string } {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS).toISOString();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).run(now.toISOString());
  db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`).run(
    hashToken(rawToken),
    userId,
    expiresAt,
    now.toISOString(),
  );
  return { rawToken, expiresAt };
}

export function getSessionUser(rawToken: string | undefined): SessionUser | null {
  if (!rawToken) return null;
  const row = db
    .prepare(`
      SELECT u.id, u.name, u.email, u.role, u.avatar_url
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1
    `)
    .get(hashToken(rawToken), new Date().toISOString()) as
    | { id: number; name: string; email: string; role: Role; avatar_url: string | null }
    | undefined;
  if (!row) return null;
  return { id: row.id, name: row.name, email: row.email, role: row.role, avatarUrl: row.avatar_url };
}

export function revokeSession(rawToken: string | undefined): void {
  if (!rawToken) return;
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hashToken(rawToken));
}
```

### 1e. Kunci PIN supervisor

Ganti fungsi `verifySupervisorPin` yang lama dengan versi ini:
```ts
// shortcut: counters live in this process only, fine for one server, move to the DB if scaled out.
const pinFails = new Map<number, { count: number; lockedUntil: number }>();

export function verifySupervisorPin(pin: string, byUserId: number): SessionUser | null {
  const now = Date.now();
  const rec = pinFails.get(byUserId);
  if (rec && rec.lockedUntil > now) {
    throw new DomainError('LOCKED', 'Terlalu banyak PIN salah. Coba lagi dalam 15 menit.');
  }
  const supervisors = db
    .prepare(`SELECT id, name, email, role, avatar_url, supervisor_pin_hash FROM users WHERE role IN ('OWNER', 'ADMIN') AND active = 1 AND supervisor_pin_hash IS NOT NULL`)
    .all() as {
    id: number;
    name: string;
    email: string;
    role: Role;
    avatar_url: string | null;
    supervisor_pin_hash: string;
  }[];

  for (const sup of supervisors) {
    if (verifySecret(pin, sup.supervisor_pin_hash)) {
      pinFails.delete(byUserId);
      return {
        id: sup.id,
        name: sup.name,
        email: sup.email,
        role: sup.role,
        avatarUrl: sup.avatar_url,
      };
    }
  }
  const count = (rec && rec.lockedUntil === 0 ? rec.count : 0) + 1;
  pinFails.set(byUserId, { count, lockedUntil: count >= MAX_FAILED_ATTEMPTS ? now + LOCK_DURATION_MS : 0 });
  return null;
}
```

Fungsi lain di `auth.ts` tidak berubah (`hashSecret`, `verifySecret`, `hashToken`, `needsInitialSetup`, `authenticateUser`, `extractTokenFromRequest`, `requireAuth`, `requirePermission`).

---

## 2. `server.ts`

### 2a. Tambah import di bagian atas

Cari:
```ts
import fs from 'fs';
```
Ganti dengan:
```ts
import crypto from 'crypto';
import fs from 'fs';
```

### 2b. Endpoint `POST /api/auth/setup`

Cari:
```ts
  const schema = z.object({
    password: z.string().min(6, 'Kata sandi minimal 6 karakter').max(100),
    supervisorPin: z.string().regex(/^\d{4,8}$/, 'PIN Supervisor harus 4-8 digit angka').optional(),
  });
  const parsed = schema.parse(req.body);
```
Ganti dengan:
```ts
  const schema = z.object({
    setupToken: z.string().min(1, 'Kode setup wajib diisi'),
    password: z.string().min(6, 'Kata sandi minimal 6 karakter').max(100),
    supervisorPin: z.string().regex(/^\d{6,8}$/, 'PIN Supervisor harus 6-8 digit angka'),
  });
  const parsed = schema.parse(req.body);
  const expectedToken = process.env.SETUP_TOKEN?.trim();
  if (!expectedToken) {
    throw new DomainError('FORBIDDEN', 'SETUP_TOKEN belum diatur di server.');
  }
  const given = crypto.createHash('sha256').update(parsed.setupToken).digest();
  if (!crypto.timingSafeEqual(given, crypto.createHash('sha256').update(expectedToken).digest())) {
    throw new DomainError('FORBIDDEN', 'Kode setup salah.');
  }
```

### 2c. Endpoint void (`POST /api/sales/:id/void`)

Cari:
```ts
    supervisor = verifySupervisorPin(supervisorPin);
```
Ganti dengan:
```ts
    supervisor = verifySupervisorPin(supervisorPin, req.user!.id);
```

### 2d. Endpoint retur (`POST /api/sales/:id/return`)

Cari:
```ts
    supervisor = verifySupervisorPin(data.supervisorPin);
```
Ganti dengan:
```ts
    supervisor = verifySupervisorPin(data.supervisorPin, req.user!.id);
```

### 2e. PIN minimal 6 digit di `POST /api/staff` dan `PATCH /api/staff/:id`

Ada dua baris yang sama persis. Ganti keduanya:

Cari:
```ts
    supervisorPin: z.string().regex(/^\d{4,8}$/).optional(),
```
Ganti dengan:
```ts
    supervisorPin: z.string().regex(/^\d{6,8}$/).optional(),
```

---

## 3. `src/server/domain/sales.ts`

### 3a. Pemanggil PIN di `createSale`

Cari:
```ts
      supervisorUser = verifySupervisorPin(input.supervisorPin);
```
Ganti dengan:
```ts
      supervisorUser = verifySupervisorPin(input.supervisorPin, cashier.id);
```

### 3b. `voidSale`: ambil `customer_id`

Cari:
```ts
      .prepare(`SELECT id, invoice_no, shift_id, total, status, cashier_name FROM sales WHERE id = ?`)
      .get(saleId) as
      | { id: number; invoice_no: string; shift_id: number | null; total: number; status: string; cashier_name: string }
      | undefined;
```
Ganti dengan:
```ts
      .prepare(`SELECT id, invoice_no, shift_id, customer_id, total, status, cashier_name FROM sales WHERE id = ?`)
      .get(saleId) as
      | { id: number; invoice_no: string; shift_id: number | null; customer_id: number | null; total: number; status: string; cashier_name: string }
      | undefined;
```

### 3c. `voidSale`: bersihkan piutang dan total belanja

Cari baris ini (ada di dalam `voidSale`, setelah loop `finEntries`):
```ts
    db.prepare(`UPDATE sales SET status = 'DIBATALKAN', void_reason = ? WHERE id = ?`).run(reason, saleId);
```
Tambahkan blok ini tepat SEBELUM baris itu:
```ts
    // A credit sale leaves an open receivable and counts toward the customer's spend: undo both.
    const rec = db.prepare(`SELECT id, paid_amount FROM receivables WHERE sale_id = ?`).get(saleId) as
      | { id: number; paid_amount: number }
      | undefined;
    if (rec) {
      if (rec.paid_amount > 0) {
        throw new DomainError('CONFLICT', 'Piutang transaksi ini sudah dicicil. Gunakan fitur Retur Barang.');
      }
      db.prepare(`DELETE FROM receivables WHERE id = ?`).run(rec.id);
    }
    if (sale.customer_id) {
      db.prepare(
        `UPDATE customers SET lifetime_spend_12m = MAX(0, lifetime_spend_12m - ?), tx_count_12m = MAX(0, tx_count_12m - 1) WHERE id = ?`,
      ).run(sale.total, sale.customer_id);
    }

```

---

## 4. `src/server/seed.ts`

Owner tidak lagi dibuat dengan PIN default.

Hapus baris ini:
```ts
    const pinHash = hashSecret('123456');
```

Di `INSERT INTO users` untuk Budi (OWNER), pada daftar `.run(...)`, ganti argumen kedua `pinHash` dengan `null`.

Cari:
```ts
      initialHash,
      pinHash,
      AVATAR_BUDI,
```
Ganti dengan:
```ts
      initialHash,
      null,
      AVATAR_BUDI,
```

---

## 5. `src/context/AuthContext.tsx`

Cari:
```ts
  setupOwner: (password: string, supervisorPin?: string) => Promise<void>;
```
Ganti dengan:
```ts
  setupOwner: (setupToken: string, password: string, supervisorPin: string) => Promise<void>;
```

Cari:
```ts
    async (password: string, supervisorPin?: string) => {
      const res = await apiFetch<{ user: AuthUser; token: string }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({ password, supervisorPin: supervisorPin || undefined }),
```
Ganti dengan:
```ts
    async (setupToken: string, password: string, supervisorPin: string) => {
      const res = await apiFetch<{ user: AuthUser; token: string }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({ setupToken, password, supervisorPin }),
```

---

## 6. `src/pages/LoginPage.tsx`

### 6a. State

Cari:
```tsx
  const [supervisorPin, setSupervisorPin] = useState('123456');
```
Ganti dengan:
```tsx
  const [supervisorPin, setSupervisorPin] = useState('');
  const [setupToken, setSetupToken] = useState('');
```

### 6b. Pengiriman form setup

Cari:
```tsx
        await setupOwner(password, supervisorPin.trim() || undefined);
```
Ganti dengan:
```tsx
        if (!/^\d{6,8}$/.test(supervisorPin.trim())) {
          setError('PIN Supervisor harus 6-8 digit angka.');
          setSubmitting(false);
          return;
        }
        await setupOwner(setupToken.trim(), password, supervisorPin.trim());
```

### 6c. Kolom "Kode Setup"

Di form setup, tambahkan blok ini tepat SEBELUM `<label>` yang berisi teks `PIN Supervisor (Otorisasi Void / Retur / Diskon Khusus)`:
```tsx
              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-on-surface-subtle">Kode Setup (SETUP_TOKEN di server)</span>
                <input
                  type="password"
                  value={setupToken}
                  onChange={(e) => setSetupToken(e.target.value)}
                  autoComplete="off"
                  className="w-full rounded border border-border-subtle bg-surface px-4 py-2.5 text-[14px] text-on-surface focus:border-primary focus:ring-1 focus:ring-primary"
                />
              </label>

```

### 6d. Kolom PIN

Pada `<input>` PIN supervisor:
- Ganti `pattern="\d{4,8}"` dengan `pattern="\d{6,8}"`.
- Ganti `placeholder="4-8 digit angka"` dengan `placeholder="6-8 digit angka"`.

---

## 7. `.env.example`

Cari:
```
# ADMIN_PASSCODE: Optional initial Owner password override for Toko Sumber Bahagia.
```
Tambahkan ini tepat SEBELUM baris itu:
```
# SETUP_TOKEN: Required once, to activate the Owner account on first run. Use a long random value.
SETUP_TOKEN=""

```

---

## 8. `src/server/db.ts` (opsional, hanya untuk tes)

Cari:
```ts
const DB_PATH = path.join(DATA_DIR, 'sumber_bahagia.db');
```
Ganti dengan:
```ts
const DB_PATH = process.env.DB_PATH ?? path.join(DATA_DIR, 'sumber_bahagia.db');
```

---

## Setelah diterapkan

1. Isi `SETUP_TOKEN` di panel Secrets AI Studio dengan nilai acak yang panjang. Tanpa itu, setup Owner selalu ditolak.
2. Kalau database sudah punya Owner dengan password, halaman setup tidak muncul dan perubahan ini tidak mengganggu login yang ada. Semua sesi lama (token bertanda tangan) tidak berlaku lagi, jadi semua orang harus login ulang.
3. Owner di database baru tidak punya PIN sampai setup selesai. Untuk database lama tanpa PIN, atur lewat Pengaturan > edit staf (PIN 6–8 digit).
4. PIN staf lama yang kurang dari 6 digit tetap berlaku sampai diganti.
5. Void tidak menurunkan tier pelanggan. Tombol evaluasi tier yang sudah ada yang menghitung ulang.
