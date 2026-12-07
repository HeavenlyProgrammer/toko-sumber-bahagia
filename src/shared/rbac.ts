export type Role = 'OWNER' | 'ADMIN' | 'KASIR' | 'GUDANG' | 'KEUANGAN';

export type Permission =
  | 'dashboard:read'
  | 'sale:create'
  | 'sale:read'
  | 'sale:void'
  | 'sale:return'
  | 'shift:manage'
  | 'product:read'
  | 'product:write'
  | 'product:price:update'
  | 'stock:read'
  | 'stock:adjust'
  | 'stock:opname'
  | 'supplier:read'
  | 'supplier:write'
  | 'po:manage'
  | 'customer:read'
  | 'customer:write'
  | 'finance:read'
  | 'finance:write'
  | 'report:read'
  | 'report:export'
  | 'notification:read'
  | 'settings:read'
  | 'settings:write'
  | 'staff:manage'
  | 'audit:read'
  | 'override:below_cost';

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  OWNER: [
    'dashboard:read',
    'sale:create',
    'sale:read',
    'sale:void',
    'sale:return',
    'shift:manage',
    'product:read',
    'product:write',
    'product:price:update',
    'stock:read',
    'stock:adjust',
    'stock:opname',
    'supplier:read',
    'supplier:write',
    'po:manage',
    'customer:read',
    'customer:write',
    'finance:read',
    'finance:write',
    'report:read',
    'report:export',
    'notification:read',
    'settings:read',
    'settings:write',
    'staff:manage',
    'audit:read',
    'override:below_cost',
  ],
  ADMIN: [
    'dashboard:read',
    'sale:read',
    'sale:void',
    'sale:return',
    'product:read',
    'product:write',
    'product:price:update',
    'stock:read',
    'stock:adjust',
    'supplier:read',
    'supplier:write',
    'po:manage',
    'customer:read',
    'customer:write',
    'finance:read',
    'report:read',
    'report:export',
    'notification:read',
    'settings:read',
    'settings:write',
    'audit:read',
  ],
  KASIR: [
    'dashboard:read',
    'sale:create',
    'sale:read',
    'shift:manage',
    'product:read',
    'stock:read',
    'customer:read',
    'customer:write',
    'notification:read',
  ],
  GUDANG: [
    'dashboard:read',
    'product:read',
    'product:write',
    'stock:read',
    'stock:adjust',
    'stock:opname',
    'supplier:read',
    'po:manage',
    'notification:read',
  ],
  KEUANGAN: [
    'dashboard:read',
    'sale:read',
    'supplier:read',
    'customer:read',
    'finance:read',
    'finance:write',
    'report:read',
    'report:export',
    'notification:read',
  ],
};

export function can(role: Role | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export type MenuKey =
  | 'dashboard'
  | 'kasir'
  | 'produk'
  | 'stok'
  | 'supplier'
  | 'pelanggan'
  | 'notifikasi'
  | 'pengaturan'
  | 'keuangan'
  | 'pemasukan-pengeluaran'
  | 'riwayat-transaksi'
  | 'laporan-penjualan';

const MENU_PERMISSION: Record<MenuKey, Permission> = {
  dashboard: 'dashboard:read',
  kasir: 'sale:create',
  produk: 'product:read',
  stok: 'stock:read',
  supplier: 'supplier:read',
  pelanggan: 'customer:read',
  notifikasi: 'notification:read',
  pengaturan: 'settings:read',
  keuangan: 'finance:read',
  'pemasukan-pengeluaran': 'finance:read',
  'riwayat-transaksi': 'sale:read',
  'laporan-penjualan': 'report:read',
};

export function canAccessMenu(role: Role | undefined | null, menu: MenuKey): boolean {
  return can(role, MENU_PERMISSION[menu]);
}
