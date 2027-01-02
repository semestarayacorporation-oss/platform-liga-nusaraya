-- ============================================================================
-- NusaRaya (nusaraya.id) — Seed Contoh PUBLIC_DB (liga_public_db)
-- Data contoh 2 provinsi: DKI Jakarta (31) & Jawa Barat (32)
-- Semua record bersifat publik non-PII untuk pengujian lokal Tahap 1.
-- ============================================================================

-- 1. Regions (Provinsi -> Kota/Kab -> Kecamatan -> Kelurahan -> Dynamic RW)
INSERT OR IGNORE INTO regions
  (id, province_code, parent_id, level, kode_wilayah_resmi, nama, slug, is_dynamic_rw, status_publik, status, score)
VALUES
  ('31', '31', NULL, 'provinsi', '31', 'DKI Jakarta', 'dki-jakarta', 0, 'tertinggi', 'active', 82.5),
  ('31.74', '31', '31', 'kota', '31.74', 'Kota Adm. Jakarta Selatan', 'jakarta-selatan', 0, 'tertinggi', 'active', 84.1),
  ('31.74.07', '31', '31.74', 'kecamatan', '31.74.07', 'Kebayoran Baru', 'kebayoran-baru', 0, 'tertinggi', 'active', 85.4),
  ('31.74.07.1001', '31', '31.74.07', 'kelurahan', '31.74.07.1001', 'Senayan', 'senayan', 0, 'tertinggi', 'active', 86.2),
  ('31.74.07.1001-RW01', '31', '31.74.07.1001', 'rw', '31.74.07.1001-RW01', 'RW 01 Senayan', 'rw-01-senayan', 1, 'tertinggi', 'active', 86.2),
  ('31.74.01', '31', '31.74', 'kecamatan', '31.74.01', 'Tebet', 'tebet', 0, 'mengejar', 'active', 76.8),
  ('31.74.01.1001', '31', '31.74.01', 'kelurahan', '31.74.01.1001', 'Tebet Timur', 'tebet-timur', 0, 'mengejar', 'active', 76.8),
  ('31.74.01.1001-RW03', '31', '31.74.01.1001', 'rw', '31.74.01.1001-RW03', 'RW 03 Tebet Timur', 'rw-03-tebet-timur', 1, 'mengejar', 'active', 76.8),

  ('32', '32', NULL, 'provinsi', '32', 'Jawa Barat', 'jawa-barat', 0, 'mengejar', 'active', 71.4),
  ('32.73', '32', '32', 'kota', '32.73', 'Kota Bandung', 'kota-bandung', 0, 'mengejar', 'active', 79.3),
  ('32.73.02', '32', '32.73', 'kecamatan', '32.73.02', 'Coblong', 'coblong', 0, 'mengejar', 'active', 80.5),
  ('32.73.02.1001', '32', '32.73.02', 'kelurahan', '32.73.02.1001', 'Dago', 'dago', 0, 'mengejar', 'active', 80.5),
  ('32.73.02.1001-RW02', '32', '32.73.02.1001', 'rw', '32.73.02.1001-RW02', 'RW 02 Dago', 'rw-02-dago', 1, 'aksi_persiapan', 'active', 63.0),
  ('32.05', '32', '32', 'kota', '32.05', 'Kabupaten Garut', 'kabupaten-garut', 0, 'terendah', 'active', 44.2),
  ('32.05.01', '32', '32.05', 'kecamatan', '32.05.01', 'Tarogong Kidul', 'tarogong-kidul', 0, 'terendah', 'active', 44.2),
  ('32.05.01.1001', '32', '32.05.01', 'kelurahan', '32.05.01.1001', 'Sukagalih', 'sukagalih', 0, 'belum_lengkap', 'active', 0.0);

-- 2. Profiles Status (Level 1, 2, 3 — Non-PII)
INSERT OR IGNORE INTO profiles_status
  (id, user_ref_id, province_code, region_id, kategori_peran, nama_usaha_atau_profesi, deskripsi_singkat, tautan_portofolio, level_validasi, status_klaim, status, is_featured, score, endorsement_count, dispute_count)
VALUES
  ('prf-001', 'usr-001', '31', '31.74.07.1001-RW01', 'umkm', 'Sentra Cetak Grafika Senayan', 'Percetakan identitas usaha & kemasan UMKM lokal.', 'https://nusaraya.id/p/grafika-senayan', 3, 'aktif', 'aktif', 1, 92.0, 14, 0),
  ('prf-002', 'usr-002', '31', '31.74.01.1001-RW03', 'komunitas', 'Forum Warga Tebet Peduli', 'Penggerak gotong royong dan agenda literasi RW 03.', NULL, 2, 'aktif', 'aktif', 0, 74.5, 6, 0),
  ('prf-003', 'usr-003', '32', '32.73.02.1001-RW02', 'pendidik', 'Rumah Literasi Dago', 'Kelas mikro literasi digital dan keuangan keluarga.', 'https://nusaraya.id/p/literasi-dago', 2, 'aktif', 'aktif', 1, 79.0, 8, 0),
  ('prf-004', 'usr-004', '32', '32.05.01.1001', 'profesional', 'Koperasi Logistik Priangan', 'Rute distribusi antar-kecamatan dan pendampingan UMKM.', NULL, 1, 'aktif', 'aktif', 0, 40.0, 1, 0);

-- 3. Contributions (4 Lapisan Publik: Statistik, Direktori, Edukasi, Market Hiper-Lokal)
INSERT OR IGNORE INTO contributions
  (id, user_ref_id, province_code, region_id, aspek_id, tipe_konten, judul, payload_json, status_validasi, status, poin_akhir, score)
VALUES
  ('ctr-001', 'usr-001', '31', '31.74.07.1001-RW01', 1, 'polling', 'Denyut Keseimbangan Kerja & Usaha Pekan Ini', '{"skala":4,"topik":"ekonomi_lokal"}', 'tervalidasi', 'aktif', 15.0, 85.0),
  ('ctr-002', 'usr-002', '31', '31.74.01.1001-RW03', 6, 'fasilitas', 'Ruang Hijau & Titik Pilah Sampah RW 03', '{"kondisi":"baik","ramah_difabel":true}', 'tervalidasi', 'aktif', 25.0, 78.0),
  ('ctr-003', 'usr-003', '32', '32.73.02.1001-RW02', 2, 'edukasi', 'Ringkasan 2 Menit: Cara Urus NIB Mandiri UMKM', '{"durasi_menit":2,"kategori":"legalitas_praktis"}', 'tervalidasi', 'aktif', 30.0, 88.0),
  ('ctr-004', 'usr-004', '32', '32.05.01.1001', 5, 'bursa_kebutuhan', 'Dicari Mitra Armada Angkut Hasil Kebun Mingguan', '{"jenis":"logistik","skala":"kecamatan"}', 'pending', 'aktif', 5.0, 50.0);

-- 4. Endorsements & Disputes (Anti-Sybil + Challenge Window 7 Hari)
INSERT OR IGNORE INTO endorsements_disputes
  (id, province_code, region_id, target_type, target_profile_id, target_id, voter_ref_id, tipe, bobot_suara, alasan_kode, catatan_publik, status, challenge_deadline)
VALUES
  ('end-001', '31', '31.74.07.1001-RW01', 'profile', 'prf-001', 'prf-001', 'usr-002', 'dukungan', 1.0, 'sesama_wilayah', 'Lokasi dan portofolio terkonfirmasi aktif.', 'diterima', NULL),
  ('end-002', '32', '32.73.02.1001-RW02', 'profile', 'prf-003', 'prf-003', 'usr-001', 'dukungan', 0.8, 'lintas_profesi', 'Materi edukasi mikro konsisten dan bermanfaat.', 'diterima', NULL),
  ('end-003', '32', '32.05.01.1001', 'profile', 'prf-004', 'prf-004', 'usr-003', 'sanggahan', 0.5, 'verifikasi_alamat', 'Mohon konfirmasi cakupan rute aktif terbaru.', 'terbuka', '2027-01-09T00:00:00.000Z');

-- 5. Region Scores (8 Aspek Kehidupan & Privacy Threshold UU PDP >= 10 responden)
INSERT OR IGNORE INTO region_scores
  (province_code, region_id, periode, skor_aspek_1, skor_aspek_2, skor_aspek_3, skor_aspek_4, skor_aspek_5, skor_aspek_6, skor_aspek_7, skor_aspek_8, indeks_keseimbangan, score, laju_pertumbuhan_7h, jumlah_kontributor_aktif, memenuhi_ambang_privasi, status, peringkat_nasional, peringkat_provinsi)
VALUES
  ('31', '31.74.07.1001', '2027-01', 88, 86, 84, 87, 89, 82, 85, 88, 86.2, 86.2, 4.8, 42, 1, 'tertinggi', 1, 1),
  ('31', '31.74.01.1001', '2027-01', 79, 80, 74, 81, 76, 75, 77, 72, 76.8, 76.8, 9.2, 28, 1, 'mengejar', 3, 2),
  ('32', '32.73.02.1001', '2027-01', 82, 88, 79, 80, 78, 81, 83, 73, 80.5, 80.5, 7.6, 35, 1, 'mengejar', 2, 1),
  ('32', '32.05.01', '2027-01', 46, 48, 45, 51, 39, 44, 49, 32, 44.2, 44.2, 1.5, 12, 1, 'terendah', 18, 8),
  ('32', '32.05.01.1001', '2027-01', 0, 0, 0, 0, 0, 0, 0, 0, 0.0, 0.0, 0.0, 3, 0, 'belum_lengkap', NULL, NULL);

-- 6. Aksi Nusa — Commercial Sponsorship & Reward-Based (Non-Investasi)
--    Nominal disimpan internal di DB; Landing Page (/) DILARANG menampilkan nilai Rp!
INSERT OR IGNORE INTO crowdfunding_campaigns
  (id, province_code, region_id, slug, judul_misi, kategori_misi, ringkasan_publik, target_dana, dana_terkumpul, progres_persen, sponsor_count, score, deadline, status)
VALUES
  ('cmp-001', '31', '31.74.01.1001', 'pelatihan-legalitas-tebet-2027', 'Misi Pelatihan Legalitas & NIB UMKM Tebet Timur', 'edukasi_legalitas', 'Dukungan kolektif untuk kelas praktis perizinan usaha dan cetak panduan warga.', 15000000, 10500000, 70.0, 9, 82.0, '2027-02-28T23:59:59.000Z', 'aktif'),
  ('cmp-002', '32', '32.05.01.1001', 'bangkitkan-data-sukagalih-2027', 'Aksi Aktivasi Data RW & Papan Info Sukagalih', 'bangkitkan_wilayah', 'Misi kolaboratif membantu kelurahan keluar dari status Data Belum Lengkap.', 10000000, 3500000, 35.0, 4, 61.0, '2027-03-15T23:59:59.000Z', 'aktif');
