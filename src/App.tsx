import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DashboardPage } from './pages/DashboardPage';
import { KasirPage } from './pages/KasirPage';
import { KeuanganPage } from './pages/KeuanganPage';
import { LaporanPenjualanPage } from './pages/LaporanPenjualanPage';
import { LoginPage } from './pages/LoginPage';
import { NotifikasiPage } from './pages/NotifikasiPage';
import { PelangganPage } from './pages/PelangganPage';
import { PemasukanPengeluaranPage } from './pages/PemasukanPengeluaranPage';
import { PengaturanPage } from './pages/PengaturanPage';
import { ProdukPage } from './pages/ProdukPage';
import { RiwayatTransaksiPage } from './pages/RiwayatTransaksiPage';
import { StokOpnamePage } from './pages/StokOpnamePage';
import { StokPage } from './pages/StokPage';
import { StrukPage } from './pages/StrukPage';
import { SupplierPage } from './pages/SupplierPage';
import { can, type Permission } from './shared/rbac';

function ProtectedRoute({
  permission,
  children,
}: {
  permission?: Permission;
  children: React.ReactNode;
}) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-warm-canvas text-on-surface-subtle text-[14px]">
        Memuat sesi Toko Sumber Bahagia...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (permission && !can(user.role, permission)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-warm-canvas p-6">
        <div className="bg-surface rounded-xl border border-border-subtle p-8 max-w-md text-center flex flex-col gap-3">
          <span className="material-symbols-outlined text-[40px] text-highlight mx-auto">lock</span>
          <h1 className="font-headline text-[18px] font-bold text-on-surface">Akses Ditolak</h1>
          <p className="text-[13px] text-text-muted">
            Peran Anda ({user.role}) tidak memiliki izin untuk membuka halaman ini.
          </p>
          <a
            href="/"
            className="mt-2 inline-flex justify-center rounded bg-primary px-4 py-2 text-[13px] font-semibold text-on-primary"
          >
            Kembali ke Dashboard
          </a>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <ProtectedRoute permission="dashboard:read">
                <DashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/kasir"
            element={
              <ProtectedRoute permission="sale:create">
                <KasirPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/struk/:id"
            element={
              <ProtectedRoute permission="sale:read">
                <StrukPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/produk"
            element={
              <ProtectedRoute permission="product:read">
                <ProdukPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/stok"
            element={
              <ProtectedRoute permission="stock:read">
                <StokPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/stok/opname"
            element={
              <ProtectedRoute permission="stock:opname">
                <StokOpnamePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/supplier"
            element={
              <ProtectedRoute permission="supplier:read">
                <SupplierPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/pelanggan"
            element={
              <ProtectedRoute permission="customer:read">
                <PelangganPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/notifikasi"
            element={
              <ProtectedRoute permission="notification:read">
                <NotifikasiPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/pengaturan"
            element={
              <ProtectedRoute permission="settings:read">
                <PengaturanPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/keuangan"
            element={
              <ProtectedRoute permission="finance:read">
                <KeuanganPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/pemasukan-pengeluaran"
            element={
              <ProtectedRoute permission="finance:read">
                <PemasukanPengeluaranPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/riwayat-transaksi"
            element={
              <ProtectedRoute permission="sale:read">
                <RiwayatTransaksiPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/laporan-penjualan"
            element={
              <ProtectedRoute permission="report:read">
                <LaporanPenjualanPage />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
