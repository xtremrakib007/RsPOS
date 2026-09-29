// i18nBackOffice.js — Bahasa Melayu and Chinese for the back-office
// screens (products, inventory, purchasing, customers, accounting, reports,
// settings). Each row: [English, Bahasa Melayu, 中文]. Matched on the whole
// text of a label / button / heading / table header (domTranslate.js), so
// customer names, product names and numbers are never touched.
const ROWS = [
  // common actions
  ["Save", "Simpan", "保存"], ["Cancel", "Batal", "取消"], ["Edit", "Sunting", "编辑"], ["Delete", "Padam", "删除"],
  ["Add", "Tambah", "添加"], ["Remove", "Buang", "移除"], ["View", "Lihat", "查看"], ["Print", "Cetak", "打印"],
  ["Search", "Cari", "搜索"], ["Refresh", "Muat semula", "刷新"], ["Close", "Tutup", "关闭"], ["Open", "Buka", "打开"],
  ["Done", "Selesai", "完成"], ["Send", "Hantar", "发送"], ["Approve", "Lulus", "批准"], ["Decline", "Tolak", "拒绝"],
  ["Export CSV", "Eksport CSV", "导出 CSV"], ["Export Excel", "Eksport Excel", "导出 Excel"], ["Export PDF", "Eksport PDF", "导出 PDF"],
  ["Export", "Eksport", "导出"], ["Import", "Import", "导入"], ["Import CSV/Excel", "Import CSV/Excel", "导入 CSV/Excel"],
  ["Download CSV", "Muat turun CSV", "下载 CSV"], ["Download a template", "Muat turun templat", "下载模板"],
  ["Reload", "Muat semula", "重新加载"], ["Clear", "Kosongkan", "清除"], ["Adjust", "Laras", "调整"], ["Record", "Rekod", "记录"],
  ["Activate", "Aktifkan", "启用"], ["Deactivate", "Nyahaktif", "停用"], ["Configure", "Tetapkan", "配置"], ["Details", "Butiran", "详情"],
  ["Log out", "Log keluar", "退出登录"], ["Retry", "Cuba lagi", "重试"], ["Resume", "Sambung", "继续"], ["Discard", "Buang", "放弃"],
  ["Restore", "Pulihkan", "恢复"], ["Backup", "Sandaran", "备份"], ["Reset to default", "Set semula", "恢复默认"],
  ["Test print", "Cetak ujian", "测试打印"], ["Reorder", "Pesan semula", "补货"], ["Remind", "Ingatkan", "提醒"], ["Call", "Telefon", "致电"],
  ["Map", "Peta", "地图"], ["Check status", "Semak status", "查询状态"], ["Mark paid", "Tanda dibayar", "标记已付"],
  ["Mark received", "Tanda diterima", "标记已收货"], ["Mark Sent", "Tanda dihantar", "标记已发送"],

  // common fields / table headers
  ["Date", "Tarikh", "日期"], ["Time", "Masa", "时间"], ["Status", "Status", "状态"], ["Name", "Nama", "名称"], ["Phone", "Telefon", "电话"],
  ["Email", "E-mel", "电邮"], ["Address", "Alamat", "地址"], ["City", "Bandar", "城市"], ["State", "Negeri", "州属"], ["Postcode", "Poskod", "邮编"],
  ["Country", "Negara", "国家"], ["Note", "Nota", "备注"], ["Notes", "Nota", "备注"], ["Note (optional)", "Nota (pilihan)", "备注（可选）"],
  ["Remarks", "Catatan", "备注"], ["Reason", "Sebab", "原因"], ["Reason (optional)", "Sebab (pilihan)", "原因（可选）"], ["Type", "Jenis", "类型"],
  ["Category", "Kategori", "类别"], ["Brand", "Jenama", "品牌"], ["Code", "Kod", "代码"], ["Ref", "Rujukan", "参考"], ["Reference", "Rujukan", "参考"],
  ["Description", "Keterangan", "描述"], ["Details", "Butiran", "详情"], ["Action", "Tindakan", "操作"], ["Source", "Sumber", "来源"],
  ["Product", "Produk", "商品"], ["Products", "Produk", "商品"], ["Item", "Item", "项目"], ["Items", "Item", "项目"], ["Variant", "Varian", "规格"],
  ["SKU", "SKU", "SKU"], ["Barcode", "Kod bar", "条码"], ["Price", "Harga", "价格"], ["Selling price", "Harga jualan", "售价"],
  ["Cost price", "Harga kos", "成本价"], ["Unit cost", "Kos seunit", "单位成本"], ["Price each", "Harga seunit", "单价"],
  ["Quantity", "Kuantiti", "数量"], ["Amount", "Amaun", "金额"], ["Total", "Jumlah", "合计"], ["Subtotal", "Subjumlah", "小计"],
  ["Line total", "Jumlah baris", "行合计"], ["Discount", "Diskaun", "折扣"], ["Tax", "Cukai", "税"], ["Sales Tax", "Cukai Jualan", "销售税"],
  ["Service Tax", "Cukai Perkhidmatan", "服务税"], ["Balance", "Baki", "余额"], ["Paid", "Dibayar", "已付"], ["Unpaid", "Belum dibayar", "未付"],
  ["Due", "Perlu dibayar", "应付"], ["Due date", "Tarikh akhir", "到期日"], ["Overdue", "Tertunggak", "逾期"], ["Outstanding", "Tertunggak", "未结"],
  ["Debit", "Debit", "借方"], ["Credit", "Kredit", "赊账"], ["Payment", "Bayaran", "付款"], ["Payment method", "Kaedah bayaran", "付款方式"],
  ["Paid by", "Dibayar dengan", "付款方式"], ["Method", "Kaedah", "方式"], ["Receipt", "Resit", "收据"], ["Receipts", "Resit", "收据"],
  ["Invoice", "Invois", "发票"], ["Invoices", "Invois", "发票"], ["Invoice date", "Tarikh invois", "发票日期"], ["Customer", "Pelanggan", "顾客"],
  ["Customers", "Pelanggan", "顾客"], ["Supplier", "Pembekal", "供应商"], ["Branch", "Cawangan", "分行"], ["All branches", "Semua cawangan", "所有分行"],
  ["Cashier", "Juruwang", "收银员"], ["Role", "Peranan", "角色"], ["Username", "Nama pengguna", "用户名"], ["Full name", "Nama penuh", "全名"],
  ["Company", "Syarikat", "公司"], ["Company name", "Nama syarikat", "公司名称"], ["Company address", "Alamat syarikat", "公司地址"],
  ["Active", "Aktif", "有效"], ["Inactive", "Tidak aktif", "无效"], ["All", "Semua", "全部"], ["None", "Tiada", "无"], ["Month", "Bulan", "月份"],
  ["From", "Dari", "从"], ["To", "Hingga", "至"], ["When", "Bila", "时间"], ["Terms", "Terma", "条款"], ["Stock", "Stok", "库存"],
  ["In stock", "Dalam stok", "有货"], ["Min", "Min", "最低"], ["Minimum", "Minimum", "最低"], ["Value", "Nilai", "价值"],
  ["Revenue", "Hasil", "营业额"], ["Margin", "Margin", "毛利率"], ["Gross profit", "Untung kasar", "毛利"], ["Net profit", "Untung bersih", "净利润"],
  ["Cost of goods", "Kos barangan", "销货成本"], ["Expense", "Perbelanjaan", "开支"], ["Expenses", "Perbelanjaan", "开支"],
  ["Credit limit", "Had kredit", "信用额度"], ["Payment terms", "Terma bayaran", "付款条件"], ["Credit balance", "Baki kredit", "赊账余额"],
  ["Received", "Diterima", "已收"], ["Refunded", "Dibayar balik", "已退款"], ["Refund", "Bayaran balik", "退款"], ["Draft", "Draf", "草稿"],
  ["Sent", "Dihantar", "已发送"], ["Expired", "Luput", "已过期"], ["Expiry", "Luput", "有效期"], ["Expiry date", "Tarikh luput", "有效日期"],
  ["Qty", "Kuantiti", "数量"], ["Copies", "Salinan", "份数"], ["Group", "Kumpulan", "组别"], ["Points", "Mata", "积分"], ["Order", "Pesanan", "订单"],
  ["Orders", "Pesanan", "订单"], ["Bank", "Bank", "银行"], ["Cash", "Tunai", "现金"], ["Business", "Perniagaan", "企业"], ["Individual", "Individu", "个人"],
  ["Gender", "Jantina", "性别"], ["Date of birth", "Tarikh lahir", "出生日期"], ["Nationality", "Kewarganegaraan", "国籍"], ["Occupation", "Pekerjaan", "职业"],
  ["Contact person", "Orang untuk dihubungi", "联系人"], ["Billing address", "Alamat bil", "账单地址"], ["Shipping address", "Alamat penghantaran", "送货地址"],
  ["Currency", "Mata wang", "货币"], ["Template", "Templat", "模板"], ["Label", "Label", "标签"], ["Label size", "Saiz label", "标签尺寸"],
  ["Paper width", "Lebar kertas", "纸张宽度"], ["Receipt printer", "Pencetak resit", "收据打印机"], ["Receipt language", "Bahasa resit", "收据语言"],
  ["Receipt footer message", "Mesej kaki resit", "收据底部信息"], ["Appearance", "Rupa", "外观"], ["Header colour", "Warna pengepala", "标题颜色"],
  ["Company profile", "Profil syarikat", "公司资料"], ["Role permissions", "Kebenaran peranan", "角色权限"], ["Till approvals", "Kelulusan kaunter", "收银审批"],
  ["Company logo", "Logo syarikat", "公司标志"], ["Registration no.", "No. pendaftaran", "注册号"], ["SST no.", "No. SST", "SST 号码"],

  // page titles and menu extras
  ["Invoices & Aging", "Invois & Umur Hutang", "发票与账龄"], ["Deliveries", "Penghantaran", "送货"], ["Reports", "Laporan", "报表"],
  ["Settings", "Tetapan", "设置"], ["Notifications", "Pemberitahuan", "通知"], ["Audit Log", "Log Audit", "审计日志"],
  ["Hardware & Devices", "Perkakasan & Peranti", "硬件与设备"], ["Backup & Restore", "Sandaran & Pemulihan", "备份与恢复"],
  ["Customer Ledger", "Lejar Pelanggan", "顾客账"], ["Supplier Ledger", "Lejar Pembekal", "供应商账"], ["Cash Book", "Buku Tunai", "现金簿"],
  ["Petty Cash", "Tunai Runcit", "零用金"], ["Petty cash", "Tunai runcit", "零用金"], ["Employees & Access", "Pekerja & Akses", "员工与权限"],
  ["Loyalty", "Kesetiaan", "会员积分"], ["Promotions", "Promosi", "促销"], ["Suppliers", "Pembekal", "供应商"], ["Branches", "Cawangan", "分行"],
  ["Purchase Orders", "Pesanan Belian", "采购订单"], ["Purchase Returns", "Pulangan Belian", "采购退货"], ["Supplier Invoices", "Invois Pembekal", "供应商发票"],
  ["Goods Received Notes", "Nota Terimaan Barang", "收货单"], ["Inventory", "Inventori", "库存"], ["Quotations", "Sebut Harga", "报价单"],
  ["Order history", "Sejarah pesanan", "订单记录"], ["E-Invoice (LHDN)", "e-Invois (LHDN)", "电子发票 (LHDN)"],

  // inventory
  ["Stock levels", "Paras stok", "库存水平"], ["Stock take", "Kiraan stok", "盘点"], ["History", "Sejarah", "记录"], ["Batches & expiry", "Kelompok & luput", "批次与有效期"],
  ["Transfers", "Pindahan", "调拨"], ["Serials", "No. siri", "序列号"], ["Low stock", "Stok rendah", "低库存"], ["Low-stock alerts", "Amaran stok rendah", "低库存提醒"],
  ["Expiry alerts", "Amaran luput", "过期提醒"], ["Receive batch", "Terima kelompok", "收货批次"], ["Batch no.", "No. kelompok", "批号"],
  ["Batch / lot number", "No. kelompok / lot", "批号 / 批次号"], ["Est. left", "Anggaran baki", "估计剩余"], ["Write off", "Hapus kira", "报废"],
  ["Expired, still in stock", "Luput, masih dalam stok", "已过期仍有库存"], ["All batches", "Semua kelompok", "所有批次"],
  ["Expired & expiring", "Luput & hampir luput", "已过期与即将过期"], ["Minimum stock", "Stok minimum", "最低库存"], ["Opening stock", "Stok permulaan", "期初库存"],
  ["Reorder level", "Paras pesanan semula", "补货水平"], ["Suggested order", "Pesanan dicadangkan", "建议订货"], ["Nothing to reorder", "Tiada perlu dipesan", "无需补货"],
  ["Sells/day", "Jualan/hari", "日销量"], ["Days left", "Hari berbaki", "剩余天数"], ["New stock take", "Kiraan stok baharu", "新盘点"],
  ["Counted", "Dikira", "已盘点"], ["Difference", "Beza", "差异"], ["Expected", "Dijangka", "预期"], ["Resulting stock", "Stok selepas", "结余库存"],
  ["Manual adjustment", "Pelarasan manual", "手动调整"], ["Adjustment", "Pelarasan", "调整"], ["Stock value (cost)", "Nilai stok (kos)", "库存价值（成本）"],

  // purchasing
  ["+ New purchase order", "+ Pesanan belian baharu", "+ 新采购订单"], ["Create purchase order", "Cipta pesanan belian", "创建采购订单"],
  ["Deliver to branch", "Hantar ke cawangan", "送至分行"], ["+ Add product", "+ Tambah produk", "+ 添加商品"], ["+ Add supplier", "+ Tambah pembekal", "+ 添加供应商"],
  ["Qty received", "Kuantiti diterima", "收货数量"], ["Qty returned", "Kuantiti dipulangkan", "退货数量"], ["Record invoice", "Rekod invois", "记录发票"],
  ["Record return", "Rekod pulangan", "记录退货"], ["+ New return", "+ Pulangan baharu", "+ 新退货"], ["Invoiced", "Diinvois", "已开票"], ["Not invoiced", "Belum diinvois", "未开票"],

  // customers / accounting
  ["Add customer", "Tambah pelanggan", "添加顾客"], ["Credit customer", "Pelanggan kredit", "赊账顾客"], ["Credit customers", "Pelanggan kredit", "赊账顾客"],
  ["Record payment", "Rekod bayaran", "记录收款"], ["Apply adjustment", "Buat pelarasan", "应用调整"], ["Payment amount", "Amaun bayaran", "付款金额"],
  ["Amount received", "Amaun diterima", "收到金额"], ["Send payment reminder (WhatsApp)", "Hantar peringatan bayaran (WhatsApp)", "发送付款提醒 (WhatsApp)"],
  ["Request higher limit", "Mohon had lebih tinggi", "申请提高额度"], ["Current balance owed", "Baki hutang semasa", "当前欠款"],
  ["Aging by customer", "Umur hutang ikut pelanggan", "按顾客账龄"], ["Not yet due", "Belum tamat tempoh", "未到期"], ["1–30 days", "1–30 hari", "1–30 天"],
  ["31–60 days", "31–60 hari", "31–60 天"], ["61–90 days", "61–90 hari", "61–90 天"], ["Over 90 days", "Lebih 90 hari", "超过 90 天"],
  ["Total owed", "Jumlah hutang", "欠款总额"], ["Over 90 days", "Lebih 90 hari", "超过 90 天"], ["Statement", "Penyata", "对账单"], ["Print statement", "Cetak penyata", "打印对账单"],
  ["Balance brought forward", "Baki dibawa ke hadapan", "上期结余"], ["Part paid", "Dibayar sebahagian", "部分付款"], ["Credit days", "Hari kredit", "信用天数"],
  ["Price level", "Paras harga", "价格等级"], ["Pricing", "Harga", "定价"], ["Customer group", "Kumpulan pelanggan", "顾客组别"],
  ["Loyalty points", "Mata kesetiaan", "会员积分"], ["Purchase history", "Sejarah pembelian", "购买记录"], ["Credit ledger", "Lejar kredit", "赊账记录"],
  ["Cash in", "Tunai masuk", "现金收入"], ["Cash out", "Tunai keluar", "现金支出"], ["Record expense", "Rekod perbelanjaan", "记录开支"],
  ["+ Add expense", "+ Tambah perbelanjaan", "+ 添加开支"], ["Account codes (match your chart of accounts)", "Kod akaun (ikut carta akaun anda)", "会计科目代码（对应您的科目表）"],
  ["Accounting export", "Eksport perakaunan", "会计导出"], ["Profit by product", "Untung ikut produk", "按商品利润"], ["Price changes", "Perubahan harga", "价格变动"],
  ["Finance", "Kewangan", "财务"], ["Purchases", "Belian", "采购"], ["Branch comparison", "Perbandingan cawangan", "分行比较"],
  ["Cashier performance", "Prestasi juruwang", "收银员表现"], ["Sales report", "Laporan jualan", "销售报表"], ["No data in this range", "Tiada data dalam julat ini", "此范围内无数据"],

  // deliveries
  ["To deliver", "Untuk dihantar", "待送货"], ["Out now", "Sedang dihantar", "配送中"], ["Out for delivery", "Dalam penghantaran", "配送中"],
  ["Delivered", "Telah dihantar", "已送达"], ["Not delivered", "Tidak dihantar", "未送达"], ["My deliveries", "Penghantaran saya", "我的送货"],
  ["All open", "Semua terbuka", "所有未完成"], ["Delivered (7 days)", "Telah dihantar (7 hari)", "已送达（7 天）"], ["Take this delivery", "Ambil penghantaran ini", "接这单"],
  ["Couldn't deliver", "Tidak dapat dihantar", "无法送达"], ["Print DO", "Cetak DO", "打印送货单"], ["Received by", "Diterima oleh", "签收人"],
  ["Receiver", "Penerima", "收货人"], ["Deliver on", "Hantar pada", "送货日期"], ["Note for driver", "Nota untuk pemandu", "给司机的备注"],
  ["Save delivery", "Simpan penghantaran", "保存送货"], ["Not a delivery", "Bukan penghantaran", "非送货"],

  // settings / hardware
  ["Printer & appearance", "Pencetak & rupa", "打印机与外观"], ["A4 invoices & statements", "Invois & penyata A4", "A4 发票与对账单"],
  ["Invoice title", "Tajuk invois", "发票标题"], ["Invoice footer / terms", "Kaki invois / terma", "发票底部 / 条款"],
  ["Save printer settings", "Simpan tetapan pencetak", "保存打印机设置"], ["Printer label", "Label pencetak", "打印机标签"], ["Devices", "Peranti", "设备"],
  ["Connection type", "Jenis sambungan", "连接方式"], ["Open drawer", "Buka laci", "打开钱箱"],

  // empty states
  ["No products", "Tiada produk", "没有商品"], ["No products yet", "Belum ada produk", "还没有商品"], ["No customers found", "Tiada pelanggan ditemui", "未找到顾客"],
  ["No suppliers yet", "Belum ada pembekal", "还没有供应商"], ["No purchase orders yet", "Belum ada pesanan belian", "还没有采购订单"],
  ["No quotations", "Tiada sebut harga", "没有报价单"], ["No held sales", "Tiada jualan ditahan", "没有挂单"], ["Nothing here", "Tiada apa-apa", "暂无内容"],
  ["No matching products.", "Tiada produk sepadan.", "没有匹配的商品。"], ["No promotions yet", "Belum ada promosi", "还没有促销"],
  ["All stocked up", "Stok mencukupi", "库存充足"], ["No customer owes anything", "Tiada pelanggan berhutang", "没有顾客欠款"],
  ["No expenses recorded.", "Tiada perbelanjaan direkodkan.", "没有开支记录。"], ["No stock movements yet", "Belum ada pergerakan stok", "还没有库存变动"],
  ["Loading…", "Memuatkan…", "加载中…"], ["Saving…", "Menyimpan…", "保存中…"],
];

export const MS_BACKOFFICE = Object.fromEntries(ROWS.map(([en, ms]) => [en, ms]));
export const ZH_BACKOFFICE = Object.fromEntries(ROWS.map(([en, , zh]) => [en, zh]));
