// brand.js — a company's own name and logo on RsPOS (shops sold with the
// STSB platform show their brand instead of RsPOS's).
//
//   In the app:          companies/{id}.name and .logoUrl (Shell.jsx).
//   On the sign-in page: brands/{key} (public: name and logo only), from
//                        /login?c=<key>, else the brand this device last
//                        signed in with.
import { doc, getDoc } from "firebase/firestore";
import { db } from "../firebase.js";

const KEY = "rspos_brand";
const SAFE_KEY = /^[a-z][a-z0-9-]{2,29}$/;
const httpsUrl = (u) => (/^https:\/\/[^\s"'<>]{4,300}$/.test(String(u || "")) ? String(u) : "");

/** The plain look: RsPOS's own. */
export const DEFAULT_BRAND = { key: "", name: "RsSmart POS", logoUrl: "/icons/icon-192.png", own: false };

/** A brand record → what the screens show; RsPOS's own look when there is nothing usable. */
export function brandOf(raw, key = "") {
  const name = String(raw?.name || "").trim().slice(0, 80);
  if (!name) return DEFAULT_BRAND;
  return { key, name, logoUrl: httpsUrl(raw.logoUrl) || DEFAULT_BRAND.logoUrl, own: true };
}

/** The brand this device remembers (set after a sign-in to a branded shop). */
export function rememberedBrand() {
  try {
    const b = JSON.parse(localStorage.getItem(KEY) || "null");
    return b && b.name ? brandOf(b, b.key || "") : DEFAULT_BRAND;
  } catch {
    return DEFAULT_BRAND;
  }
}
export function rememberBrand(b) {
  try {
    if (b && b.own) localStorage.setItem(KEY, JSON.stringify({ key: b.key, name: b.name, logoUrl: b.logoUrl }));
  } catch { /* private mode */ }
}

/** The sign-in page's brand: ?c=<key> (looked up), else the remembered one. */
export async function loginBrand(search) {
  const key = String(new URLSearchParams(search || "").get("c") || "").toLowerCase();
  if (!SAFE_KEY.test(key)) return rememberedBrand();
  try {
    const s = await getDoc(doc(db, "brands", key));
    const b = s.exists() ? brandOf(s.data(), key) : DEFAULT_BRAND;
    rememberBrand(b);
    return b.own ? b : rememberedBrand();
  } catch {
    return rememberedBrand();
  }
}

/** The app's brand for a signed-in company: a shop sold with the STSB platform shows its own
 * name and logo; any other shop keeps RsPOS's look. */
export function companyBrand(company) {
  if (!company || !company.platformCompany) return DEFAULT_BRAND;
  return brandOf(company, company.platformCompany);
}
