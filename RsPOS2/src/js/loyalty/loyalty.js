// loyalty.js — PRD "Reward Points". The earn rate saved here is read
// directly by checkout.js (companies/{id}.loyalty.pointsPerCurrency) — this
// page is what turns accrual, which was already wired into checkout.js,
// into something a company can actually configure instead of it being
// permanently off. Manual adjustment covers correcting a mistaken accrual
// or a goodwill bonus without needing a fake sale.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast } from "../core/ui.js";
import { db } from "../../config/firebase-config.js";
import { doc, getDoc, updateDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

let customers = [];

function renderTop() {
  const top = [...customers].filter((c) => c.loyaltyPoints > 0).sort((a, b) => (b.loyaltyPoints || 0) - (a.loyaltyPoints || 0)).slice(0, 8);
  document.getElementById("ly-top").innerHTML = top.length
    ? top.map((c) => `<div style="display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid #eceeec"><span>${c.name}</span><span class="mono">${c.loyaltyPoints} pts</span></div>`).join("")
    : `<p class="hint">No points earned yet.</p>`;
}

async function init() {
  await requireAuth({ roles: ["owner", "manager", "supervisor", "cashier", "sales_rep"], page: "loyalty" });
  mountShell("/src/pages/loyalty.html", { title: "Loyalty" });

  const companyRef = doc(db, "companies", Session.get().companyId);
  const companySnap = await getDoc(companyRef);
  document.getElementById("ly-rate").value = companySnap.data()?.loyalty?.pointsPerCurrency ?? 0;

  const canEditRate = ["owner", "manager"].includes(Session.get().role);
  document.getElementById("ly-save").style.display = canEditRate ? "" : "none";
  document.getElementById("ly-save").addEventListener("click", async () => {
    const rate = Number(document.getElementById("ly-rate").value || 0);
    try {
      await updateDoc(companyRef, { loyalty: { pointsPerCurrency: rate } });
      Toast.ok("Earn rate saved");
    } catch (e) { Toast.err("Failed: " + e.message); }
  });

  customers = await TenantDB.listDocs("customers", [TenantDB.orderBy("name")]);
  renderTop();
  const custSelect = document.getElementById("ly-customer");
  custSelect.innerHTML = customers.map((c) => `<option value="${c.id}">${c.name} (${c.loyaltyPoints ?? 0} pts)</option>`).join("");

  document.getElementById("ly-adjust").addEventListener("click", async () => {
    const custId = custSelect.value;
    const delta = parseInt(document.getElementById("ly-points").value);
    if (!custId || !delta) { Toast.err("Pick a customer and a non-zero point amount."); return; }
    const cust = customers.find((c) => c.id === custId);
    try {
      await TenantDB.updateDocById("customers", custId, { loyaltyPoints: Math.max(0, (cust.loyaltyPoints || 0) + delta) });
      Toast.ok("Points adjusted");
      cust.loyaltyPoints = Math.max(0, (cust.loyaltyPoints || 0) + delta);
      custSelect.innerHTML = customers.map((c) => `<option value="${c.id}" ${c.id === custId ? "selected" : ""}>${c.name} (${c.loyaltyPoints ?? 0} pts)</option>`).join("");
      renderTop();
    } catch (e) { Toast.err("Failed: " + e.message); }
  });
}

init();
