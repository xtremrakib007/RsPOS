// company-switch.js — the multi-company switcher shell.js links to.
// Depends on Session.resolveMemberships(uid), which required a real fix
// (see session.js) to actually return rows instead of silently nothing.
import { requireAuth } from "../core/require-auth.js";
import { Session, landingPageFor } from "../core/session.js";
import { db } from "../../config/firebase-config.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const listEl = document.getElementById("cw-list");

async function init() {
  const session = await requireAuth({});
  const memberships = await Session.resolveMemberships(session.uid);
  if (memberships.length <= 1) {
    listEl.innerHTML = `<p class="hint">You're only a member of one company.</p>`;
    return;
  }
  const rows = await Promise.all(memberships.map(async (m) => {
    const companySnap = await getDoc(doc(db, "companies", m.companyId));
    return { ...m, companyName: companySnap.exists() ? companySnap.data().name : m.companyId };
  }));
  listEl.innerHTML = rows.map((r) => `
    <button class="btn btn-block" data-company="${r.companyId}" type="button" style="justify-content:space-between; margin-bottom:8px">
      <span>${r.companyName}</span><span class="badge badge-muted">${r.role}</span>
    </button>`).join("");
  listEl.querySelectorAll("[data-company]").forEach((b) => b.addEventListener("click", async () => {
    const activated = await Session.activateCompany(session.uid, b.dataset.company, {});
    location.href = landingPageFor(activated.role);
  }));
}

init();
