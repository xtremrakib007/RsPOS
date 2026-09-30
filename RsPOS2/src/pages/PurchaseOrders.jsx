  return (
    <Modal title="Suggested order" wide onClose={onClose}>
      <p className="hint">{loadingAllProducts ? "Loading the full product catalog for reorder suggestions…" : "Items at or below their minimum stock, or that will run out within 7 days at the last 30 days' selling rate. Quantity fills up to 'Order up to' (Products → Edit), or 14 days of sales."}</p>
      {ctx?.branches.length > 1 && (