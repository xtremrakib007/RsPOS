package com.rspos.receipt.mapper

import com.rspos.pos.model.PaymentMethod
import com.rspos.pos.model.SaleTransaction
import com.rspos.receipt.model.ReceiptData
import com.rspos.receipt.model.ReceiptLine
import com.rspos.receipt.model.ReceiptPayment

object SaleToReceiptMapper {

    fun map(
        sale: SaleTransaction,
        outletName: String,
        cashierName: String,
        customerName: String? = null,
        taxRuleNames: Map<String, String> = emptyMap() // taxRuleId -> display name, e.g. "SST 6%"
    ): ReceiptData = ReceiptData(
        saleId = sale.id,
        invoiceNo = sale.invoiceNo,
        outletName = outletName,
        cashierName = cashierName,
        createdAtMillis = sale.createdAt,
        lines = sale.items.map {
            ReceiptLine(
                name = it.product.name,
                quantity = it.quantity,
                unitPrice = it.unitPrice,
                lineTotal = it.netSubtotal
            )
        },
        subtotal = sale.grossSubtotal,
        discountTotal = sale.lineDiscountsTotal + sale.cartDiscountAmount,
        taxLines = sale.taxLines.map { (ruleId, amount) -> (taxRuleNames[ruleId] ?: "Tax") to amount },
        grandTotal = sale.grandTotal,
        payments = sale.payments.map {
            ReceiptPayment(
                methodLabel = it.method.displayName(),
                amount = it.amount,
                reference = it.reference
            )
        },
        customerName = customerName,
        balanceDue = sale.balanceDue.coerceAtLeast(0.0)
    )

    private fun PaymentMethod.displayName(): String = when (this) {
        PaymentMethod.CASH -> "Cash"
        PaymentMethod.CARD -> "Card"
        PaymentMethod.QR -> "QR"
        PaymentMethod.CREDIT -> "Credit"
    }
}
