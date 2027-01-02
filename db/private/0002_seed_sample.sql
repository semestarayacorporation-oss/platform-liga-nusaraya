-- ============================================================================
-- NusaRaya (nusaraya.id) — Seed Contoh PRIVATE_DB (liga_private_db)
-- HANYA UNTUK PENGUJIAN LOKAL.
-- Seluruh hash di bawah adalah nilai DUMMY SHA-256/PBKDF2 (bukan akun produksi).
-- ============================================================================

-- 1. Users (Tanpa email/WA/password plaintext!)
INSERT OR IGNORE INTO users
  (id, nama, email_hash, wa_hash, password_hash, role_akses, level_validasi, reputasi_poin, province_code, region_id_rw, status, consent_uu_pdp, consent_at)
VALUES
  ('usr-001', 'Admin Contoh Nusaraya', '1111111111111111111111111111111111111111111111111111111111111111', 'aaaa111111111111111111111111111111111111111111111111111111111111', 'pbkdf2-sha256$100000$0000000000000000$dummyhashonly00000000000000000000000000000000000000000000000000', 'admin', 3, 250.0, '31', '31.74.07.1001-RW01', 'aktif', 1, '2027-01-01T00:00:00.000Z'),
  ('usr-002', 'Koordinator Tebet (Contoh)', '2222222222222222222222222222222222222222222222222222222222222222', 'bbbb222222222222222222222222222222222222222222222222222222222222', 'pbkdf2-sha256$100000$0000000000000000$dummyhashonly00000000000000000000000000000000000000000000000000', 'agen', 2, 120.0, '31', '31.74.01.1001-RW03', 'aktif', 1, '2027-01-01T00:00:00.000Z'),
  ('usr-003', 'Moderator Dago (Contoh)', '3333333333333333333333333333333333333333333333333333333333333333', 'cccc333333333333333333333333333333333333333333333333333333333333', 'pbkdf2-sha256$100000$0000000000000000$dummyhashonly00000000000000000000000000000000000000000000000000', 'moderator_lokal', 2, 95.0, '32', '32.73.02.1001-RW02', 'aktif', 1, '2027-01-01T00:00:00.000Z'),
  ('usr-004', 'Warga Garut (Contoh)', '4444444444444444444444444444444444444444444444444444444444444444', 'dddd444444444444444444444444444444444444444444444444444444444444', 'pbkdf2-sha256$100000$0000000000000000$dummyhashonly00000000000000000000000000000000000000000000000000', 'user', 1, 20.0, '32', '32.05.01.1001', 'aktif', 1, '2027-01-01T00:00:00.000Z');

-- 2. Verifications & Orders
INSERT OR IGNORE INTO verifications_orders
  (id, reference_code, user_id, profile_id, province_code, region_id, paket_layanan, status_pembayaran, status_verifikasi, status, reviewer_id, catatan_internal_admin)
VALUES
  ('ord-001', 'NR-ORD-2027-0001', 'usr-001', 'prf-001', '31', '31.74.07.1001-RW01', 'verifikasi_lvl3', 'paid', 'approved', 'completed', 'usr-001', 'Dokumen NIB & portofolio telah lolos verifikasi contoh.'),
  ('ord-002', 'NR-ORD-2027-0002', 'usr-002', 'prf-002', '31', '31.74.01.1001-RW03', 'sponsor_wilayah', 'paid', 'approved', 'in_progress', 'usr-001', 'Sponsor lokal untuk misi pelatihan legalitas Tebet Timur.');

-- 3. Financial Ledger (Contoh Split "4 Kantong": 40% / 30% / 20% / 10% dari net_margin)
INSERT OR IGNORE INTO financial_ledger
  (id, entry_ref, order_id, user_id, province_code, region_id, sumber_tipe, gross_amount, hpp_vendor_internal, net_margin, split_founder, split_agent_pool, split_region_fund, split_tax_reserve, currency, status_pembayaran, status, deskripsi)
VALUES
  ('ldg-001', 'NR-LDG-2027-0001', 'ord-001', 'usr-001', '31', '31.74.07.1001-RW01', 'verifikasi_lvl3', 500000, 100000, 400000, 160000, 120000, 80000, 40000, 'IDR', 'lunas', 'posted', 'Verifikasi Resmi Level 3 (contoh split 4 kantong).'),
  ('ldg-002', 'NR-LDG-2027-0002', 'ord-002', 'usr-002', '31', '31.74.01.1001-RW03', 'sponsor_wilayah', 2000000, 500000, 1500000, 600000, 450000, 300000, 150000, 'IDR', 'lunas', 'posted', 'Sponsor komersial wilayah Tebet Timur (contoh).');

-- 4. Agent Wallets & Payouts (Berbasis kinerja nyata + contoh bounty wilayah terendah 1.5x)
INSERT OR IGNORE INTO agent_wallets_payouts
  (id, reference_code, agent_user_id, ledger_id, province_code, region_id, jenis_fee, multiplier, nominal, currency, destination_hash, status, tgl_cair)
VALUES
  ('agt-001', 'NR-PAY-2027-0001', 'usr-002', 'ldg-002', '31', '31.74.01.1001-RW03', 'closing_sponsor', 1.0, 150000, 'IDR', 'eeee000000000000000000000000000000000000000000000000000000000001', 'available', NULL),
  ('agt-002', 'NR-PAY-2027-0002', 'usr-002', 'ldg-001', '32', '32.05.01', 'bounty_terendah', 1.5, 75000, 'IDR', 'eeee000000000000000000000000000000000000000000000000000000000001', 'pending_verifikasi', NULL);
