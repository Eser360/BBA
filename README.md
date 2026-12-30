# Akıllı Beslenme ve Hidrasyon Asistanı (PWA)

50–100+ km uzun mesafe yol bisikleti sürüşleri için geliştirilmiş, tamamen çevrimdışı (**local-first**), tek el / eldiven dostu bir beslenme, sıvı ve elektrolit yönetim asistanı.

Sunucu veya veritabanı bağımlılığı olmadan **Astro + Preact + TypeScript** ile geliştirilmiştir; tüm sürüş planları, envanter kataloğu ve tüketim kayıtları tarayıcının `IndexedDB` ve `localStorage` katmanlarında saklanır.

---

## Öne Çıkan Özellikler

- **Sürüş Planlama & Hızlı Paketleme (`/`)**
  - Mesafe (km), tahmini tırmanış (m), hedeflenen ortalama hız (km/s), ortam sıcaklığı (°C), toplam matara kapasitesi (ml), sürücü ağırlığı (kg) ve terleme seviyesine (`low` / `moderate` / `high`) göre saatlik ve toplam sıvı, karbonhidrat (CHO) ve sodyum hedefleri.
  - **Ön tanımlı Sade Su** veya katalogdaki izotonik/elektrolit içecek seçimi; matara başı sodyum açığı (`bottleGapMg`) varsa ek elektrolit/tuz önerisi.
  - **Ter Hızı Kalibrasyonu (Tartı Testi):** Sürüş öncesi/sonrası kilo farkı, içilen sıvı ve süre üzerinden ter hızı (`ml/saat`), vücut kütlesi kaybı yüzdesi (`>= %2` dehidrasyon uyarısı), mide toleransı üst içim tavanı ve kalibrasyon çarpanı hesabı.
  - **Opsiyonel GPX Yükleme:** GPX izindeki tırmanış segmentlerini algılar ve katı gıda alımını tırmanış öncesi düzlüğe kaydırır.
  - **Sürüş Öncesi Hızlı Paketleme Kartı:** Eklenen sürüş envanterini, matara dolum kilometrelerini ve cep kontrol özetini tek kartta gösterir.

- **Envanter ve Tarif Kataloğu (`/inventory/`)**
  - 4 kategori sekmesi: **Ev Yapımı İçecekler**, **Doğal Gıdalar**, **Hazır İçecekler**, **Hazır Yiyecekler**.
  - Her kartta `kcal · g CHO · mg Na` özeti, mikro değerler (potasyum, protein, yağ, kafein), tarif notu, adet çarpanı (`−` / `+`) ve tek tıkla **+ Envantere Ekle**.

- **Canlı Sürüş HUD Ekranı (`/hud/`)**
  - **İlk 20. Dakika Erken Yudum Kuralı:** İlk tüketim uyarısı daima 20. dakikada başlar; sonraki aralıklar mide toleransı tavanı ve matara kapasitesine göre segmentlenir.
  - **Hibrit GPS Modu (`Geolocation API`):** `accuracy <= 25 m` filtreli mesafe ve hız takibi; duruş/ışık kayması gürültü filtresi; sinyal koptuğunda veya izin verilmediğinde otomatik zamanlayıcı fallback (`nextDueAt - Date.now()` mutlak zaman damgası).
  - **Tek El / Eldiven Dostu Kontroller:** Sıvı ve Katı tüketim için iki büyük buton, 5 saniyelik **Geri Al (Undo)** şeridi, **+15 dk Ertele**, **Matara Dolduruldu**, `Wake Lock` ekran açık tutma, pil koruma karartma modu, Web Audio bip ve `speechSynthesis` (`tr-TR`) sesli anons.

- **Sürüş Sonu Özet & Veri Yönetimi (`/summary/`)**
  - Hedef vs. gerçekleşen sıvı, karbonhidrat ve sodyum yüzdeleri, GPS/Fallback kullanım oranı.
  - **Tek Soruluk Kalibrasyon:** *Az kaldı (+%8)* / *Tam yetti* / *Fazla geldi (-%7)* geri bildirimiyle sonraki benzer sıcaklıktaki sürüşler için katsayı güncelleme.
  - Tek tıkla **Markdown Özet Kartı** kopyalama, **JSON** ve **CSV** dışa/içe aktarım.

- **Çevrimdışı PWA & Güvenli Güncelleme**
  - `Cache First` Service Worker (`src/sw.ts` → `public/sw.js`).
  - Aktif sürüş (`status === 'active'`) sürerken `skipWaiting` ile arayüz yenilenmez; güncelleme yalnızca sürüş bittikten sonra veya kullanıcı onayıyla uygulanır.

---

## Proje Yapısı

```text
src/
├── pages/
│   ├── index.astro            # Sürüş Planlama + Ter Hızı Kalibrasyonu + Hızlı Paketleme
│   ├── inventory.astro        # Kategorili Yakıt/Tarif Kataloğu ve Sürüş Envanteri
│   ├── hud.astro              # Canlı HUD Ekranı
│   └── summary.astro          # Sürüş Sonu Özet, Kalibrasyon ve Export/Import
├── domain/
│   ├── types.ts               # Veri modelleri
│   ├── seedData.ts            # Varsayılan sürüş ve kalibrasyon başlangıç verileri
│   ├── nutritionEngine.ts     # Sıvı, CHO, sodyum, tartı testi ve GPX eğim hesapları
│   ├── scheduleBuilder.ts     # 20. dk erken yudum, GPX kaydırma ve hibrit tetikleyici
│   └── __tests__/             # Domain ve GPS birim testleri
├── data/
│   └── fuelCatalog.ts         # DEFAULT_FUEL_CATALOG
├── services/
│   ├── gps/gpsTracker.ts      # Haversine, gürültü filtresi ve watchPosition sarmalayıcısı
│   ├── storage/               # IndexedDB (db.ts), JSON/CSV/Markdown (export.ts), ridePack.ts
│   ├── notifications/         # Web Audio + speechSynthesis (audioCue.ts), wakeLock.ts
│   └── pwa/registerSW.ts      # Aktif sürüş korumalı SW kaydı
├── components/
│   ├── HudApp.tsx
│   ├── HudTimerBar.tsx
│   ├── QuickLogActions.tsx
│   └── BottleFillBanner.tsx
├── sw.ts
└── manifest.webmanifest
```

---

## Kurulum ve Komutlar

Gereksinimler: **Node.js 20+**

```bash
# Bağımlılıkları yükle
npm install

# Geliştirme sunucusunu başlat
npm run dev

# Birim testlerini çalıştır (Node test runner)
npm test

# Service Worker + Astro üretim derlemesi
npm run build

# Derlenen statik PWA çıktısını yerel olarak önizle
npm run preview
```

---

## Lisans

Bu proje [LICENSE](LICENSE) dosyasında belirtilen lisans koşulları altındadır.
