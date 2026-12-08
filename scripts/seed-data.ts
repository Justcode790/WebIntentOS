/**
 * Deterministic synthetic data generators. No real customer information.
 * A fixed PRNG seed makes every run of `npm run seed` reproduce the same
 * database, which matters for demos and for the end-to-end tests.
 */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Rng {
  next: () => number;
  int: (min: number, max: number) => number;
  pick: <T>(arr: readonly T[]) => T;
  weighted: <T>(entries: readonly [T, number][]) => T;
  bool: (p: number) => boolean;
}

export function makeRng(seed: number): Rng {
  const next = mulberry32(seed);
  const int = (min: number, max: number) => Math.floor(next() * (max - min + 1)) + min;
  return {
    next,
    int,
    pick: <T>(arr: readonly T[]) => arr[int(0, arr.length - 1)] as T,
    weighted: <T>(entries: readonly [T, number][]) => {
      const total = entries.reduce((s, [, w]) => s + w, 0);
      let r = next() * total;
      for (const [v, w] of entries) {
        r -= w;
        if (r <= 0) return v;
      }
      return entries[entries.length - 1]![0];
    },
    bool: (p: number) => next() < p,
  };
}

export const PRODUCT_CATALOG: {
  sku: string;
  name: string;
  category: string;
  brand: string;
  price: number;
  cost: number;
  rating: number;
  ratingCount: number;
  stock: number;
  reorder: number;
  attrs: Record<string, string>;
}[] = [
  // --- Audio: the natural "compare these three" cluster ---
  { sku: 'AUD-NC700', name: 'SonicWave NC700 Over-Ear ANC Headphones', category: 'Audio', brand: 'SonicWave', price: 18990, cost: 11200, rating: 4.6, ratingCount: 2841, stock: 42, reorder: 15, attrs: { driver: '40mm', anc: 'Hybrid', batteryHours: '38', weight: '254g', codec: 'LDAC' } },
  { sku: 'AUD-PULSE5', name: 'Kinetic Pulse 5 Wireless Headphones', category: 'Audio', brand: 'Kinetic', price: 12499, cost: 7600, rating: 4.3, ratingCount: 1902, stock: 8, reorder: 20, attrs: { driver: '40mm', anc: 'Feedforward', batteryHours: '45', weight: '231g', codec: 'AAC' } },
  { sku: 'AUD-STUDIO3', name: 'Auris Studio 3 Reference Headphones', category: 'Audio', brand: 'Auris', price: 24990, cost: 16400, rating: 4.8, ratingCount: 967, stock: 23, reorder: 10, attrs: { driver: '45mm', anc: 'Adaptive', batteryHours: '30', weight: '289g', codec: 'LDAC' } },
  { sku: 'AUD-BUDS2', name: 'SonicWave Buds 2 TWS Earbuds', category: 'Audio', brand: 'SonicWave', price: 6499, cost: 3700, rating: 4.1, ratingCount: 5120, stock: 164, reorder: 40, attrs: { driver: '11mm', anc: 'Hybrid', batteryHours: '28', weight: '48g', codec: 'AAC' } },
  { sku: 'AUD-SB90', name: 'Kinetic SoundBar 90 Dolby Atmos', category: 'Audio', brand: 'Kinetic', price: 32990, cost: 21500, rating: 4.4, ratingCount: 612, stock: 11, reorder: 8, attrs: { channels: '5.1.2', power: '520W', hdmi: 'eARC' } },
  // --- Computing ---
  { sku: 'CMP-ULTRA14', name: 'Nimbus Ultra 14 Laptop (16GB/512GB)', category: 'Computing', brand: 'Nimbus', price: 89990, cost: 68000, rating: 4.5, ratingCount: 1204, stock: 19, reorder: 10, attrs: { cpu: 'Core Ultra 7', ram: '16GB', ssd: '512GB', screen: '14" OLED' } },
  { sku: 'CMP-ULTRA16', name: 'Nimbus Ultra 16 Creator Laptop (32GB/1TB)', category: 'Computing', brand: 'Nimbus', price: 149990, cost: 118000, rating: 4.7, ratingCount: 488, stock: 6, reorder: 8, attrs: { cpu: 'Core Ultra 9', ram: '32GB', ssd: '1TB', screen: '16" Mini-LED' } },
  { sku: 'CMP-KB81', name: 'Vertex KB81 Mechanical Keyboard', category: 'Computing', brand: 'Vertex', price: 8999, cost: 5100, rating: 4.6, ratingCount: 3310, stock: 97, reorder: 30, attrs: { switches: 'Tactile Brown', layout: '81-key', connectivity: 'Tri-mode' } },
  { sku: 'CMP-MS7', name: 'Vertex Glide MS7 Wireless Mouse', category: 'Computing', brand: 'Vertex', price: 4499, cost: 2300, rating: 4.4, ratingCount: 2187, stock: 143, reorder: 35, attrs: { dpi: '26000', weight: '63g', battery: '90h' } },
  { sku: 'CMP-MON27', name: 'Clearview 27" 4K USB-C Monitor', category: 'Computing', brand: 'Clearview', price: 38990, cost: 27800, rating: 4.3, ratingCount: 841, stock: 3, reorder: 12, attrs: { size: '27"', resolution: '3840x2160', refresh: '144Hz' } },
  { sku: 'CMP-DOCK9', name: 'Clearview Dock 9 Thunderbolt Hub', category: 'Computing', brand: 'Clearview', price: 15990, cost: 9900, rating: 4.0, ratingCount: 402, stock: 54, reorder: 20, attrs: { ports: '11', power: '96W PD' } },
  // --- Mobile ---
  { sku: 'MOB-ZEN9', name: 'Zenith 9 Smartphone 256GB', category: 'Mobile', brand: 'Zenith', price: 64990, cost: 48500, rating: 4.5, ratingCount: 7420, stock: 71, reorder: 25, attrs: { display: '6.7" LTPO', chip: 'Z9 Octa', camera: '50MP', battery: '5000mAh' } },
  { sku: 'MOB-ZEN9P', name: 'Zenith 9 Pro Smartphone 512GB', category: 'Mobile', brand: 'Zenith', price: 94990, cost: 72000, rating: 4.7, ratingCount: 3188, stock: 28, reorder: 15, attrs: { display: '6.9" LTPO', chip: 'Z9 Octa+', camera: '200MP', battery: '5400mAh' } },
  { sku: 'MOB-LITE4', name: 'Zenith Lite 4 Smartphone 128GB', category: 'Mobile', brand: 'Zenith', price: 18990, cost: 13400, rating: 4.0, ratingCount: 9871, stock: 210, reorder: 50, attrs: { display: '6.5" LCD', chip: 'Z-Lite', camera: '48MP', battery: '5200mAh' } },
  { sku: 'MOB-CASE9', name: 'Zenith 9 Aramid Protective Case', category: 'Mobile', brand: 'Zenith', price: 2499, cost: 780, rating: 4.2, ratingCount: 1540, stock: 318, reorder: 60, attrs: { material: 'Aramid fibre', drop: '3m' } },
  { sku: 'MOB-CHG65', name: 'Voltstream 65W GaN Charger', category: 'Mobile', brand: 'Voltstream', price: 3299, cost: 1450, rating: 4.5, ratingCount: 2663, stock: 7, reorder: 40, attrs: { power: '65W', ports: '2C+1A' } },
  // --- Wearables ---
  { sku: 'WER-PULSE', name: 'Kinetic Pulse Smartwatch 46mm', category: 'Wearables', brand: 'Kinetic', price: 21990, cost: 14200, rating: 4.4, ratingCount: 1877, stock: 36, reorder: 15, attrs: { display: 'AMOLED', gps: 'Dual-band', battery: '7d' } },
  { sku: 'WER-BAND7', name: 'Kinetic Band 7 Fitness Tracker', category: 'Wearables', brand: 'Kinetic', price: 3999, cost: 1900, rating: 4.1, ratingCount: 6210, stock: 189, reorder: 50, attrs: { display: 'AMOLED', battery: '14d', spo2: 'Yes' } },
  { sku: 'WER-RING2', name: 'Auris Ring 2 Sleep Tracker', category: 'Wearables', brand: 'Auris', price: 27990, cost: 18600, rating: 4.2, ratingCount: 311, stock: 14, reorder: 10, attrs: { material: 'Titanium', battery: '6d' } },
  // --- Home ---
  { sku: 'HOM-PURI5', name: 'Clearview Purifier 5 HEPA', category: 'Home', brand: 'Clearview', price: 19990, cost: 12800, rating: 4.3, ratingCount: 922, stock: 2, reorder: 12, attrs: { coverage: '560 sqft', filter: 'H13 HEPA' } },
  { sku: 'HOM-VAC8', name: 'Kinetic Vac 8 Robot Vacuum', category: 'Home', brand: 'Kinetic', price: 42990, cost: 29500, rating: 4.1, ratingCount: 507, stock: 17, reorder: 8, attrs: { suction: '8000Pa', lidar: 'Yes' } },
  { sku: 'HOM-CAM3', name: 'Clearview Cam 3 Security Camera', category: 'Home', brand: 'Clearview', price: 5499, cost: 2900, rating: 3.9, ratingCount: 1433, stock: 88, reorder: 30, attrs: { resolution: '2K', nightVision: 'Colour' } },
  { sku: 'HOM-ESP2', name: 'Auris Espresso 2 Bean-to-Cup', category: 'Home', brand: 'Auris', price: 58990, cost: 41000, rating: 4.6, ratingCount: 264, stock: 9, reorder: 6, attrs: { pressure: '19 bar', grinder: 'Conical burr' } },
  { sku: 'HOM-LAMP4', name: 'Voltstream Desk Lamp 4 Pro', category: 'Home', brand: 'Voltstream', price: 6999, cost: 3200, rating: 4.4, ratingCount: 788, stock: 124, reorder: 25, attrs: { cri: '95+', brightness: '1200 lux' } },
];

export const CUSTOMER_NAMES = [
  'Ananya Rao', 'Vikram Mehta', 'Priya Nair', 'Rahul Bose', 'Sneha Kulkarni',
  'Arjun Desai', 'Meera Iyer', 'Kabir Shah', 'Divya Pillai', 'Rohan Gupta',
  'Ishita Banerjee', 'Aditya Verma', 'Nandini Reddy', 'Siddharth Jain', 'Tara Menon',
  'Karan Malhotra', 'Pooja Chatterjee', 'Dev Anand', 'Riya Saxena', 'Harsh Vardhan',
  'Lakshmi Krishnan', 'Imran Qureshi', 'Anjali Dutta', 'Nikhil Joshi',
];

export { FAILURE_PROFILES } from '../src/lib/domain/failure-catalog';
