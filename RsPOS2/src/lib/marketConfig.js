// marketConfig.js — country-specific market defaults for RsPOS SaaS.
// Rates are defaults only; merchants can configure their actual tax treatment.
// Payment providers are intentionally capability labels, not hard-coded gateways.

export const MARKET_PROFILES = {
  MY: { country: "MY", name: "Malaysia", currency: "MYR", locale: "en-MY", timezone: "Asia/Kuala_Lumpur", taxMode: "sst", defaultTaxes: { salesTaxRate: 0, serviceTaxRate: 0 }, languages: ["en", "ms", "zh"], qr: ["DuitNow QR"], card: true },
  BD: { country: "BD", name: "Bangladesh", currency: "BDT", locale: "en-BD", timezone: "Asia/Dhaka", taxMode: "vat", defaultTaxes: { vatRate: 15 }, languages: ["en", "bn"], qr: ["Bangla QR", "bKash", "Nagad", "Rocket"], card: true },
  IN: { country: "IN", name: "India", currency: "INR", locale: "en-IN", timezone: "Asia/Kolkata", taxMode: "gst", defaultTaxes: { cgstRate: 0, sgstRate: 0, igstRate: 0 }, languages: ["en", "hi"], qr: ["UPI QR"], card: true },
  PK: { country: "PK", name: "Pakistan", currency: "PKR", locale: "en-PK", timezone: "Asia/Karachi", taxMode: "sales_tax", defaultTaxes: { salesTaxRate: 0 }, languages: ["en", "ur"], qr: ["Raast QR"], card: true },
  NP: { country: "NP", name: "Nepal", currency: "NPR", locale: "en-NP", timezone: "Asia/Kathmandu", taxMode: "vat", defaultTaxes: { vatRate: 13 }, languages: ["en", "ne"], qr: ["Fonepay QR", "NepalPay QR"], card: true },
};

export const COUNTRY_OPTIONS = Object.values(MARKET_PROFILES);
export const CURRENCY_OPTIONS = [...new Map(COUNTRY_OPTIONS.map((p) => [p.currency, p])).values()];

export function marketFor(value) {
  if (!value) return MARKET_PROFILES.MY;
  return MARKET_PROFILES[value] || MARKET_PROFILES[String(value).toUpperCase()] || MARKET_PROFILES.MY;
}

export function localeForCompany(company) {
  return company?.locale || marketFor(company?.country).locale;
}

export function currencyForCompany(company) {
  return company?.currency || marketFor(company?.country).currency;
}

export function defaultTaxProfile(company) {
  return marketFor(company?.country).defaultTaxes;
}
