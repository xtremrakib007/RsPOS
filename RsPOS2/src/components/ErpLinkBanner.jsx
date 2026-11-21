// ErpLinkBanner.jsx — shown on Inventory and Products when the company is
// linked to an ERP (companies/{id}.erpLinked, set by the ERP): products from
// the ERP get their stock and price from it.
import { useSession } from "../lib/session.jsx";
import { useCompany } from "../lib/useCompany.jsx";

export default function ErpLinkBanner() {
  const { session } = useSession();
  const company = useCompany(session?.companyId);
  if (!company?.erpLinked) return null;
  return (
    <div className="info-banner" style={{ marginBottom: 14 }} data-testid="erp-link-banner">
      Linked to the ERP: products from the ERP get their price and stock from it, and every till sale or refund
      comes off the ERP&apos;s stock by itself. Receive, adjust and count those products in the ERP. Your own
      products (not from the ERP) are managed here as before.
    </div>
  );
}
