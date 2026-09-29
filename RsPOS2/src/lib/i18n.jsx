// i18n.jsx — screen language (English / Bahasa Malaysia / 中文) for every
// screen (cashier screens via t(), back office via domTranslate.js), plus
// receipt wording (English, Bahasa Malaysia, or both).
//
// Text is looked up by its English wording: t("Sub Total") gives the
// Malay or Chinese text when one exists, else the English. The language is
// per device/browser (a till can be BM while the office PC is English);
// changing it reloads the page so every screen switches at once.

import { MS_BACKOFFICE, ZH_BACKOFFICE } from "./i18nBackOffice.js";

const KEY = "rspos.lang";

export const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "ms", label: "Bahasa Melayu" },
  { value: "zh", label: "中文" },
  { value: "bn", label: "বাংলা" },
  { value: "hi", label: "हिन्दी" },
  { value: "ur", label: "اردو" },
  { value: "ne", label: "नेपाली" },
];

const MS = {
  // menu
  "Sell": "Jualan", "Sales": "Jualan", "Dashboard": "Papan Pemuka", "New Sale": "Jualan Baru", "Held Sales": "Jualan Ditahan",
  "Order History": "Sejarah Jualan", "Refunds": "Bayaran Balik", "Quotations": "Sebut Harga",
  "Operations": "Operasi", "Products": "Produk", "Inventory": "Inventori", "Purchase Orders": "Pesanan Belian",
  "Goods Received (GRN)": "Terimaan Barang (GRN)", "Suppliers": "Pembekal", "Supplier Invoices": "Invois Pembekal",
  "Purchase Returns": "Pulangan Belian", "Branches": "Cawangan", "Cash Register": "Mesin Tunai", "Barcode Labels": "Label Kod Bar",
  "People": "Orang", "Customers": "Pelanggan", "Employees & Access": "Pekerja & Akses", "Loyalty": "Kesetiaan", "Promotions": "Promosi",
  "Accounting": "Perakaunan", "Customer Ledger": "Lejar Pelanggan", "Invoices & Aging": "Invois & Umur Hutang", "Deliveries": "Penghantaran", "Supplier Ledger": "Lejar Pembekal", "Cash Book": "Buku Tunai",
  "Petty Cash": "Tunai Runcit", "Expenses": "Perbelanjaan", "E-Invoice (LHDN)": "e-Invois (LHDN)",
  "Insights": "Laporan", "Reports": "Laporan", "Notifications": "Pemberitahuan", "Audit Log": "Log Audit",
  "Setup": "Tetapan", "Settings": "Tetapan", "Hardware & Devices": "Perkakasan & Peranti", "Backup & Restore": "Sandaran & Pulih",
  "Log out": "Log keluar", "Switch company": "Tukar syarikat", "Online": "Dalam talian", "Offline — queued locally": "Luar talian — disimpan dahulu",
  "No branch": "Tiada cawangan", "Language": "Bahasa",
  // POS
  "Enter ITEM CODE or Scan Product": "Masukkan KOD ITEM atau Imbas Produk", "Quick items": "Item pantas",
  "Cash sale — walk-in customer": "Jualan tunai — pelanggan biasa", "Select customer for credit": "Pilih pelanggan untuk kredit",
  "Change customer": "Tukar pelanggan", "Use walk-in / cash": "Guna pelanggan biasa / tunai",
  "Product Name/Desc": "Nama Produk", "Unit Price": "Harga Seunit", "Qty": "Kuantiti", "Discount": "Diskaun", "Total": "Jumlah", "Customer display": "Paparan Pelanggan",
  "Scan a barcode/QR, or search above to add a product.": "Imbas kod bar/QR, atau cari di atas untuk tambah produk.",
  "Return": "Pulangan", "Exchange": "Tukar Barang", "Price Inquiry": "Semak Harga", "Home Delivery": "Penghantaran",
  "Loyalty ID": "ID Ahli", "Loyalty Update": "Kemas Kini Ahli", "Void": "Batal", "No Sale": "Buka Laci", "Hold": "Tahan",
  "Sub Total": "Jumlah Kecil", "Promo": "Promosi", "Tax": "Cukai", "Total Items": "Jumlah Item", "Total Amount": "Jumlah Perlu Dibayar",
  "Receipt No: ": "No. Resit: ", "Cashier: ": "Juruwang: ", "Assigned at checkout": "Diberi semasa bayaran",
  "Sell by…": "Jual mengikut…", "Price (RM)": "Harga (RM)", "Description": "Keterangan", "Add": "Tambah",
  "Price & discount": "Harga & diskaun", "Remove discount": "Buang diskaun", "Apply": "Guna", "% Percent": "% Peratus", "RM Amount": "Amaun RM",
  "Manager approval": "Kelulusan pengurus", "Owner / manager / supervisor PIN": "PIN pemilik / pengurus / penyelia", "Approve": "Lulus",
  "Wrong PIN.": "PIN salah.", "Price Checker": "Semak Harga", "in stock": "dalam stok",
  // checkout
  "Checkout": "Bayaran", "Order summary": "Ringkasan pesanan", "Subtotal": "Jumlah kecil", "Sales Tax": "Cukai Jualan",
  "Service Tax": "Cukai Perkhidmatan", "Rounding Adj.": "Pelarasan Bundar", "Total due": "Jumlah perlu dibayar", "Payment": "Bayaran",
  "Cash": "Tunai", "Card": "Kad", "E-Wallet": "E-Dompet", "DuitNow QR": "DuitNow QR", "Credit": "Kredit", "Split": "Bahagi",
  "Cash received": "Tunai diterima", "Change due": "Baki", "Exact cash": "Tunai tepat", "Complete sale": "Selesai jualan",
  "Back to cart": "Kembali ke troli", "Processing…": "Memproses…", "Promo code": "Kod promosi", "Redeem points": "Tebus mata",
  "Don't redeem": "Jangan tebus", "Reference / approval code": "Rujukan / kod kelulusan", "Transaction reference": "Rujukan transaksi",
  "(optional)": "(pilihan)", "Ask the customer to scan with their banking / e-wallet app.": "Minta pelanggan imbas dengan aplikasi bank / e-dompet.",
  "Method": "Kaedah", "Amount": "Amaun", "+ Add payment": "+ Tambah bayaran", "Fully allocated.": "Cukup diagihkan.",
  "Cash received is less than the total due.": "Tunai diterima kurang daripada jumlah perlu dibayar.",
  // login
  "New shop?": "Kedai baharu?", "Start a free 14-day trial": "Cuba percuma 14 hari", "Free 14-day trial": "Percubaan percuma 14 hari",
  "Start selling with RsPos": "Mula berniaga dengan RsPos", "No card needed. Set up your shop in a few minutes.": "Tiada kad diperlukan. Sediakan kedai anda dalam beberapa minit.",
  "Shop / company name": "Nama kedai / syarikat", "Type of business": "Jenis perniagaan", "Your name": "Nama anda", "Mobile number": "No. telefon bimbit",
  "to sign in": "untuk log masuk", "Creating your shop…": "Menyediakan kedai anda…", "Create my shop": "Cipta kedai saya", "Already have an account?": "Sudah ada akaun?",
  "Welcome back": "Selamat kembali", "Sign in to RsPos": "Log masuk ke RsPos", "Username": "Nama pengguna", "Password": "Kata laluan",
  "Sign in": "Log masuk", "Signing in…": "Sedang log masuk…",
  "Enter the username and password provided by your admin.": "Masukkan nama pengguna dan kata laluan daripada admin anda.",
};

const ZH = {
  "Sell": "销售", "Sales": "销售", "Dashboard": "仪表板", "New Sale": "新销售", "Held Sales": "挂单", "Order History": "销售记录", "Refunds": "退款",
  "Quotations": "报价", "Operations": "运营", "Products": "商品", "Inventory": "库存", "Purchase Orders": "采购订单",
  "Goods Received (GRN)": "收货 (GRN)", "Suppliers": "供应商", "Supplier Invoices": "供应商发票", "Purchase Returns": "采购退货",
  "Branches": "分店", "Cash Register": "收银机", "Barcode Labels": "条码标签", "People": "人员", "Customers": "顾客",
  "Employees & Access": "员工与权限", "Loyalty": "会员积分", "Promotions": "促销", "Accounting": "会计", "Customer Ledger": "顾客账", "Invoices & Aging": "发票与账龄", "Deliveries": "送货",
  "Supplier Ledger": "供应商账", "Cash Book": "现金簿", "Petty Cash": "零用现金", "Expenses": "开支", "E-Invoice (LHDN)": "电子发票 (LHDN)",
  "Insights": "分析", "Reports": "报表", "Notifications": "通知", "Audit Log": "审计日志", "Setup": "设置", "Settings": "设置",
  "Hardware & Devices": "硬件设备", "Backup & Restore": "备份与恢复", "Log out": "登出", "Switch company": "切换公司",
  "Online": "在线", "Offline — queued locally": "离线 — 本地暂存", "No branch": "无分店", "Language": "语言",
  "Enter ITEM CODE or Scan Product": "输入商品代码或扫描商品", "Quick items": "快捷商品",
  "Cash sale — walk-in customer": "现金销售 — 散客", "Select customer for credit": "选择赊账顾客", "Change customer": "更换顾客",
  "Use walk-in / cash": "改为散客 / 现金", "Product Name/Desc": "商品名称", "Unit Price": "单价", "Qty": "数量", "Discount": "折扣",
  "Total": "合计", "Customer display": "顾客显示屏", "Scan a barcode/QR, or search above to add a product.": "扫描条码/二维码，或在上方搜索添加商品。",
  "Return": "退货", "Exchange": "换货", "Price Inquiry": "查价", "Home Delivery": "送货", "Loyalty ID": "会员号",
  "Loyalty Update": "会员更新", "Void": "作废", "No Sale": "开钱箱", "Hold": "挂单", "Sub Total": "小计", "Promo": "促销", "Tax": "税",
  "Total Items": "商品数", "Total Amount": "应付总额", "Receipt No: ": "收据号: ", "Cashier: ": "收银员: ", "Assigned at checkout": "结账时分配",
  "Sell by…": "销售单位…", "Price (RM)": "价格 (RM)", "Description": "说明", "Add": "添加", "Price & discount": "价格与折扣",
  "Remove discount": "取消折扣", "Apply": "应用", "% Percent": "% 百分比", "RM Amount": "RM 金额", "Manager approval": "主管批准",
  "Owner / manager / supervisor PIN": "老板 / 经理 / 主管 PIN", "Approve": "批准", "Wrong PIN.": "PIN 错误。", "Price Checker": "查价",
  "in stock": "库存", "Checkout": "结账", "Order summary": "订单摘要", "Subtotal": "小计", "Sales Tax": "销售税", "Service Tax": "服务税",
  "Rounding Adj.": "舍入调整", "Total due": "应付", "Payment": "付款", "Cash": "现金", "Card": "刷卡", "E-Wallet": "电子钱包",
  "DuitNow QR": "DuitNow QR", "Credit": "赊账", "Split": "分开付款", "Cash received": "收到现金", "Change due": "找零",
  "Exact cash": "刚好现金", "Complete sale": "完成销售", "Back to cart": "返回购物车", "Processing…": "处理中…", "Promo code": "优惠码",
  "Redeem points": "积分兑换", "Don't redeem": "不兑换", "Reference / approval code": "参考 / 批准号", "Transaction reference": "交易参考",
  "(optional)": "(可选)", "Ask the customer to scan with their banking / e-wallet app.": "请顾客用银行 / 电子钱包应用扫描。",
  "Method": "方式", "Amount": "金额", "+ Add payment": "+ 添加付款", "Fully allocated.": "已全部分配。",
  "Cash received is less than the total due.": "收到的现金少于应付金额。",
  "New shop?": "新店？", "Start a free 14-day trial": "免费试用 14 天", "Free 14-day trial": "免费试用 14 天",
  "Start selling with RsPos": "用 RsPos 开始营业", "No card needed. Set up your shop in a few minutes.": "无需信用卡，几分钟即可开店。",
  "Shop / company name": "店铺 / 公司名称", "Type of business": "业务类型", "Your name": "您的姓名", "Mobile number": "手机号码",
  "to sign in": "用于登录", "Creating your shop…": "正在创建店铺…", "Create my shop": "创建我的店铺", "Already have an account?": "已有账号？",
  "Welcome back": "欢迎回来", "Sign in to RsPos": "登录 RsPos", "Username": "用户名", "Password": "密码", "Sign in": "登录",
  "Signing in…": "登录中…", "Enter the username and password provided by your admin.": "请输入管理员提供的用户名和密码。",
};

// Back-office screens: the POS / menu wording above wins where both exist.
const BN = { "Sell":"বিক্রয়","Sales":"বিক্রয়","Dashboard":"ড্যাশবোর্ড","Products":"পণ্য","Inventory":"ইনভেন্টরি","Customers":"গ্রাহক","Settings":"সেটিংস","Reports":"রিপোর্ট","Checkout":"চেকআউট","Subtotal":"উপমোট","Total":"মোট","Payment":"পেমেন্ট","Cash":"নগদ","Card":"কার্ড","Credit":"বাকিতে","Discount":"ছাড়","Tax":"কর","Qty":"পরিমাণ","Amount":"পরিমাণ","Complete sale":"বিক্রয় সম্পন্ন করুন","Sign in":"সাইন ইন" };
const HI = { "Sell":"बिक्री","Sales":"बिक्री","Dashboard":"डैशबोर्ड","Products":"उत्पाद","Inventory":"इन्वेंटरी","Customers":"ग्राहक","Settings":"सेटिंग्स","Reports":"रिपोर्ट","Checkout":"चेकआउट","Subtotal":"उप-योग","Total":"कुल","Payment":"भुगतान","Cash":"नकद","Card":"कार्ड","Credit":"उधार","Discount":"छूट","Tax":"कर","Qty":"मात्रा","Amount":"राशि","Complete sale":"बिक्री पूरी करें","Sign in":"साइन इन" };
const UR = { "Sell":"فروخت","Sales":"فروخت","Dashboard":"ڈیش بورڈ","Products":"مصنوعات","Inventory":"انوینٹری","Customers":"صارفین","Settings":"ترتیبات","Reports":"رپورٹس","Checkout":"چیک آؤٹ","Subtotal":"ذیلی کل","Total":"کل","Payment":"ادائیگی","Cash":"نقد","Card":"کارڈ","Credit":"ادھار","Discount":"رعایت","Tax":"ٹیکس","Qty":"مقدار","Amount":"رقم","Complete sale":"فروخت مکمل کریں","Sign in":"سائن اِن" };
const NE = { "Sell":"बिक्री","Sales":"बिक्री","Dashboard":"ड्यासबोर्ड","Products":"उत्पादन","Inventory":"स्टक","Customers":"ग्राहक","Settings":"सेटिङ","Reports":"रिपोर्ट","Checkout":"चेकआउट","Subtotal":"उप-जम्मा","Total":"जम्मा","Payment":"भुक्तानी","Cash":"नगद","Card":"कार्ड","Credit":"उधारो","Discount":"छुट","Tax":"कर","Qty":"परिमाण","Amount":"रकम","Complete sale":"बिक्री पूरा गर्नुहोस्","Sign in":"साइन इन" };
const DICTS = { ms: { ...MS_BACKOFFICE, ...MS }, zh: { ...ZH_BACKOFFICE, ...ZH }, bn: BN, hi: HI, ur: UR, ne: NE };

/** The dictionary for the current screen language (null for English). */
export function currentDictionary() { return DICTS[lang] || null; }

function readLang() {
  try {
    const v = localStorage.getItem(KEY);
    return DICTS[v] ? v : "en";
  } catch { return "en"; }
}

let lang = readLang();

export function getLang() { return lang; }

/** Switches the screen language (reloads so every screen changes). */
export function setLang(value) {
  try { localStorage.setItem(KEY, value); } catch { /* storage unavailable */ }
  lang = DICTS[value] ? value : "en";
  if (typeof location !== "undefined") location.reload();
}

/** Screen text in the chosen language (English when there's no translation). */
export function t(text) {
  return (DICTS[lang] && DICTS[lang][text]) || text;
}

export function LanguageSelect({ className = "" }) {
  return (
    <select className={className} aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value)}>
      {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
    </select>
  );
}

// ---- receipts ---------------------------------------------------------------
// Receipt wording follows the company's receipt language (Settings →
// Printer & appearance): "en", "ms", or "en-ms" (both). Plain ASCII only,
// so it prints on any thermal printer's built-in font.

const RECEIPT_LOCAL = {
  bn: { Receipt:"রসিদ",Date:"তারিখ",Cashier:"ক্যাশিয়ার",Subtotal:"উপমোট",Total:"মোট",Change:"ফেরত",Cash:"নগদ",Card:"কার্ড",Tax:"কর","Thank you, come again!":"ধন্যবাদ, আবার আসবেন!" },
  hi: { Receipt:"रसीद",Date:"तारीख",Cashier:"कैशियर",Subtotal:"उप-योग",Total:"कुल",Change:"वापसी",Cash:"नकद",Card:"कार्ड",Tax:"कर","Thank you, come again!":"धन्यवाद, फिर आइए!" },
  ur: { Receipt:"رسید",Date:"تاریخ",Cashier:"کیشئر",Subtotal:"ذیلی کل",Total:"کل",Change:"واپسی",Cash:"نقد",Card:"کارڈ",Tax:"ٹیکس","Thank you, come again!":"شکریہ، دوبارہ تشریف لائیں!" },
  ne: { Receipt:"रसीद",Date:"मिति",Cashier:"क्यासियर",Subtotal:"उप-जम्मा",Total:"जम्मा",Change:"फिर्ता",Cash:"नगद",Card:"कार्ड",Tax:"कर","Thank you, come again!":"धन्यवाद, फेरि आउनुहोस्!" },
};
const RECEIPT_MS = {
  "Receipt": "Resit", "Date": "Tarikh", "Cashier": "Juruwang", "Subtotal": "Jumlah kecil", "Sales Tax": "Cukai Jualan",
  "Service Tax": "Cukai Perkhidmatan", "Tax": "Cukai", "Rounding Adj.": "Pelarasan Bundar", "TOTAL": "JUMLAH", "Total": "Jumlah",
  "Change": "Baki", "Ref": "Ruj", "CASH": "TUNAI", "CARD": "KAD", "EWALLET": "E-DOMPET", "DUITNOW": "DUITNOW", "CREDIT": "KREDIT",
  "Tax No": "No. Cukai", "Reg No": "No. Daftar", "Thank you!": "Terima kasih!",
  "Thank you, come again!": "Terima kasih, sila datang lagi!",
  "Goods sold are not returnable or refundable.": "Barang yang telah dijual tidak boleh dipulangkan atau dikembalikan wang.",
  "Need an e-Invoice? Scan to request": "Perlu e-Invois? Imbas untuk mohon",
  "(before the end of this month)": "(sebelum hujung bulan ini)",
  "Scan to request one (before the end of this month)": "Imbas untuk mohon (sebelum hujung bulan ini)",
  "Need an e-Invoice?": "Perlu e-Invois?",
  "Scan for your digital receipt": "Imbas untuk resit digital",
};

/** Receipt label for `mode` ("en" | "ms" | "en-ms"). */
export function rt(text, mode = "en") {
  const local = RECEIPT_LOCAL[mode]?.[text];
  if (local) return local;
  const ms = RECEIPT_MS[text];
  if (!ms || mode === "en") return text;
  if (mode === "ms") return ms;
  return ms === text ? text : `${text} / ${ms}`;
}
