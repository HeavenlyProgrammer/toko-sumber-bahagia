import React, { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { canAccessMenu, type MenuKey } from '../../shared/rbac';
import { BRAND_LOGO_URL, SafeImage } from '../ui/SafeImage';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  menu: MenuKey;
  end?: boolean;
}

const MAIN_NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: 'grid_view', menu: 'dashboard', end: true },
  { to: '/kasir', label: 'Kasir (POS)', icon: 'point_of_sale', menu: 'kasir' },
  { to: '/produk', label: 'Produk', icon: 'directions_bike', menu: 'produk' },
  { to: '/stok', label: 'Stok', icon: 'inventory_2', menu: 'stok' },
  { to: '/supplier', label: 'Supplier', icon: 'local_shipping', menu: 'supplier' },
  { to: '/pelanggan', label: 'Pelanggan', icon: 'group', menu: 'pelanggan' },
  { to: '/notifikasi', label: 'Notifikasi', icon: 'notifications', menu: 'notifikasi' },
  { to: '/pengaturan', label: 'Pengaturan', icon: 'settings', menu: 'pengaturan' },
];

const REPORT_NAV: NavItem[] = [
  { to: '/keuangan', label: 'Keuangan', icon: 'account_balance_wallet', menu: 'keuangan' },
  { to: '/pemasukan-pengeluaran', label: 'Pemasukan & Pengeluaran', icon: 'swap_vert', menu: 'pemasukan-pengeluaran' },
  { to: '/riwayat-transaksi', label: 'Riwayat Transaksi', icon: 'receipt_long', menu: 'riwayat-transaksi' },
  { to: '/laporan-penjualan', label: 'Laporan Penjualan', icon: 'bar_chart', menu: 'laporan-penjualan' },
];

export function AppShell({
  children,
  bodyBg = 'bg-light-background',
}: {
  children: React.ReactNode;
  bodyBg?: string;
}) {
  const { user, unreadNotifications, logout } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const navigate = useNavigate();

  const visibleMain = MAIN_NAV.filter((item) => canAccessMenu(user?.role, item.menu));
  const visibleReports = REPORT_NAV.filter((item) => canAccessMenu(user?.role, item.menu));

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    isActive
      ? 'flex items-center justify-between gap-3 px-3.5 py-2.5 rounded bg-primary text-on-primary transition-colors duration-150 font-semibold text-[14px]'
      : 'flex items-center justify-between gap-3 px-3.5 py-2.5 rounded text-sidebar-muted hover:text-on-sidebar hover:bg-sidebar-surface transition-colors duration-150 text-[14px]';

  return (
    <div className={`min-h-screen w-full max-w-full overflow-x-clip flex flex-col lg:flex-row ${bodyBg} text-on-surface antialiased`}>
      {/* Tablet/Mobile Top Header */}
      <header className="lg:hidden w-full max-w-full flex items-center justify-between bg-sidebar text-on-sidebar px-4 py-2 sticky top-0 z-30 no-print">
        <Link to="/" className="flex items-center">
          <SafeImage src={BRAND_LOGO_URL} alt="Toko Sumber Bahagia" kind="logo" className="h-9 w-auto object-contain" />
        </Link>
        <div className="flex items-center gap-2">
          <Link
            to="/notifikasi"
            aria-label="Notifikasi"
            className="relative p-2 rounded text-on-sidebar hover:bg-sidebar-surface"
          >
            <span className="material-symbols-outlined text-[20px]">notifications</span>
            {unreadNotifications > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-highlight" />
            )}
          </Link>
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-label="Buka menu"
            className="p-2 rounded text-on-sidebar hover:bg-sidebar-surface"
          >
            <span className="material-symbols-outlined text-[22px]">{drawerOpen ? 'close' : 'menu'}</span>
          </button>
        </div>
      </header>

      {/* Left Sidebar (250px fixed on desktop) */}
      <aside
        className={`${
          drawerOpen ? 'flex' : 'hidden'
        } lg:flex flex-col justify-between w-full lg:w-[250px] shrink-0 bg-sidebar text-on-sidebar lg:min-h-screen p-5 z-20 no-print`}
      >
        <div className="flex flex-col gap-6">
          <Link to="/" className="hidden lg:flex items-center justify-center px-1 pt-1">
            <SafeImage src={BRAND_LOGO_URL} alt="Toko Sumber Bahagia" kind="logo" className="h-[72px] w-auto object-contain" />
          </Link>

          <nav aria-label="Menu Utama" className="flex flex-col gap-1">
            {visibleMain.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setDrawerOpen(false)}
                className={navLinkClass}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.menu === 'notifikasi' && unreadNotifications > 0 && (
                  <span className="bg-highlight text-on-highlight text-[11px] font-semibold px-1.5 py-0.5 rounded-full tabular-nums">
                    {unreadNotifications}
                  </span>
                )}
              </NavLink>
            ))}
          </nav>

          {visibleReports.length > 0 && (
            <>
              <hr className="border-sidebar-surface" />
              <div className="flex flex-col gap-1">
                <span className="px-3.5 pb-1.5 text-[12px] font-medium text-sidebar-muted">Laporan</span>
                {visibleReports.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setDrawerOpen(false)}
                    className={navLinkClass}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        {item.icon}
                      </span>
                      <span className="truncate">{item.label}</span>
                    </span>
                  </NavLink>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="pt-6 flex flex-col gap-3">
          {user && (
            <div className="flex items-center gap-2.5 px-2 py-2 rounded bg-sidebar-surface/50">
              <SafeImage
                src={user.avatarUrl}
                alt={user.name}
                kind="avatar"
                className="w-8 h-8 rounded-full object-cover shrink-0"
              />
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-on-sidebar truncate">{user.name}</p>
                <p className="text-[11px] text-sidebar-muted">{user.role}</p>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2.5 bg-sidebar-surface hover:bg-on-surface-subtle text-on-sidebar rounded py-2.5 px-4 transition-colors duration-150 text-[14px] font-semibold"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              logout
            </span>
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Content */}
      <div className="flex-1 flex flex-col lg:flex-row min-w-0 max-w-full">{children}</div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Navigasi Bawah"
        className="lg:hidden fixed bottom-0 inset-x-0 w-full max-w-full bg-surface border-t border-border-subtle px-4 py-2 flex items-center justify-around z-30 no-print"
      >
        <NavLink
          to="/"
          end
          className={({ isActive }) =>
            `flex flex-col items-center gap-0.5 ${isActive ? 'text-primary font-semibold' : 'text-text-muted'}`
          }
        >
          <span className="material-symbols-outlined text-[18px]">grid_view</span>
          <span className="text-[11px]">Dashboard</span>
        </NavLink>
        {canAccessMenu(user?.role, 'kasir') && (
          <NavLink
            to="/kasir"
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 ${isActive ? 'text-primary font-semibold' : 'text-text-muted'}`
            }
          >
            <span className="material-symbols-outlined text-[18px]">point_of_sale</span>
            <span className="text-[11px]">Kasir</span>
          </NavLink>
        )}
        {canAccessMenu(user?.role, 'stok') && (
          <NavLink
            to="/stok"
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 ${isActive ? 'text-primary font-semibold' : 'text-text-muted'}`
            }
          >
            <span className="material-symbols-outlined text-[18px]">inventory_2</span>
            <span className="text-[11px]">Stok</span>
          </NavLink>
        )}
        {canAccessMenu(user?.role, 'keuangan') && (
          <NavLink
            to="/keuangan"
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 ${isActive ? 'text-primary font-semibold' : 'text-text-muted'}`
            }
          >
            <span className="material-symbols-outlined text-[18px]">account_balance_wallet</span>
            <span className="text-[11px]">Keuangan</span>
          </NavLink>
        )}
      </nav>
    </div>
  );
}
