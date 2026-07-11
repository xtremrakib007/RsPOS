package com.rspos.pos.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.rspos.pos.model.*
import com.rspos.pos.repository.ProductRepository
import com.rspos.pos.repository.SalesRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class PosUiState(
    val cartItems: List<CartItem> = emptyList(),
    val cartDiscount: Discount? = null,
    val searchQuery: String = "",
    val searchResults: List<Product> = emptyList(),
    val heldSales: List<SaleTransaction> = emptyList(),
    val isSearching: Boolean = false,
    val scannerMode: ScannerMode = ScannerMode.NONE,
    val lastScanError: String? = null,
    val checkoutInProgress: Boolean = false,
    val lastCompletedSale: SaleTransaction? = null,
    val errorMessage: String? = null,
    val taxPreviewTotal: Double = 0.0
) {
    val grossSubtotal: Double get() = cartItems.sumOf { it.grossSubtotal }
    val lineDiscountsTotal: Double get() = cartItems.sumOf { it.lineDiscountAmount }
    val cartDiscountAmount: Double
        get() = cartDiscount?.amountFor(grossSubtotal - lineDiscountsTotal) ?: 0.0
    val taxableBase: Double get() = grossSubtotal - lineDiscountsTotal - cartDiscountAmount
    val grandTotalPreview: Double get() = taxableBase + taxPreviewTotal
}

enum class ScannerMode { NONE, CAMERA, BLUETOOTH_HID, BLUETOOTH_SPP }

@dagger.hilt.android.lifecycle.HiltViewModel
class PosViewModel @dagger.assisted.AssistedInject constructor(
    private val productRepository: ProductRepository,
    private val salesRepository: SalesRepository,
    @dagger.assisted.Assisted private val outletId: String,
    @dagger.assisted.Assisted private val cashierId: String
) : ViewModel() {

    @dagger.assisted.AssistedFactory
    interface Factory {
        fun create(outletId: String, cashierId: String): PosViewModel
    }

    private val _uiState = MutableStateFlow(PosUiState())
    val uiState: StateFlow<PosUiState> = _uiState.asStateFlow()

    // Cache of tax rules keyed by id, loaded lazily as products reference them.
    private val taxRuleCache = mutableMapOf<String, TaxRule?>()

    init {
        refreshHeldSales()
    }

    // ---------- Product search & scanning ----------

    fun setScannerMode(mode: ScannerMode) {
        _uiState.update { it.copy(scannerMode = mode, lastScanError = null) }
    }

    fun onSearchQueryChanged(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
        if (query.length < 2) {
            _uiState.update { it.copy(searchResults = emptyList()) }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isSearching = true) }
            val results = runCatching { productRepository.search(query) }.getOrDefault(emptyList())
            _uiState.update { it.copy(searchResults = results, isSearching = false) }
        }
    }

    /** Called from camera scanner, HID wedge field, or SPP scanner listener alike. */
    fun onBarcodeScanned(barcode: String) {
        viewModelScope.launch {
            val product = runCatching { productRepository.findByBarcode(barcode) }.getOrNull()
            if (product == null) {
                _uiState.update { it.copy(lastScanError = "No product found for barcode $barcode") }
                return@launch
            }
            if (product.stockQty <= 0) {
                _uiState.update { it.copy(lastScanError = "${product.name} is out of stock") }
                return@launch
            }
            addToCart(product)
        }
    }

    // ---------- Cart operations ----------

    fun addToCart(product: Product, quantity: Double = 1.0) {
        _uiState.update { state ->
            val existing = state.cartItems.find { it.product.id == product.id && it.lineDiscount == null }
            val updatedItems = if (existing != null) {
                state.cartItems.map {
                    if (it.id == existing.id) it.copy(quantity = it.quantity + quantity) else it
                }
            } else {
                state.cartItems + CartItem(product = product, quantity = quantity)
            }
            state.copy(cartItems = updatedItems, searchQuery = "", searchResults = emptyList())
        }
        recalcTaxPreview()
    }

    fun updateQuantity(cartItemId: String, quantity: Double) {
        if (quantity <= 0) {
            removeFromCart(cartItemId)
            return
        }
        _uiState.update { state ->
            state.copy(cartItems = state.cartItems.map {
                if (it.id == cartItemId) it.copy(quantity = quantity) else it
            })
        }
        recalcTaxPreview()
    }

    fun overrideUnitPrice(cartItemId: String, newPrice: Double) {
        _uiState.update { state ->
            state.copy(cartItems = state.cartItems.map {
                if (it.id == cartItemId) it.copy(unitPrice = newPrice) else it
            })
        }
    }

    fun removeFromCart(cartItemId: String) {
        _uiState.update { state ->
            state.copy(cartItems = state.cartItems.filterNot { it.id == cartItemId })
        }
        recalcTaxPreview()
    }

    fun applyLineDiscount(cartItemId: String, discount: Discount?) {
        _uiState.update { state ->
            state.copy(cartItems = state.cartItems.map {
                if (it.id == cartItemId) it.copy(lineDiscount = discount) else it
            })
        }
        recalcTaxPreview()
    }

    fun applyCartDiscount(discount: Discount?) {
        _uiState.update { it.copy(cartDiscount = discount) }
        recalcTaxPreview()
    }

    fun clearCart() {
        _uiState.update {
            it.copy(cartItems = emptyList(), cartDiscount = null, lastCompletedSale = null, taxPreviewTotal = 0.0)
        }
    }

    /** Recomputes the live tax preview shown in the totals bar / payment sheet. */
    private fun recalcTaxPreview() {
        viewModelScope.launch {
            val total = computeTaxLines().values.sum()
            _uiState.update { it.copy(taxPreviewTotal = total) }
        }
    }

    // ---------- Tax calculation ----------

    /** Computes tax per rule across current cart items, respecting inclusive vs exclusive rules. */
    private suspend fun computeTaxLines(): Map<String, Double> {
        val state = _uiState.value
        val discountRatio =
            if (state.grossSubtotal - state.lineDiscountsTotal <= 0) 0.0
            else state.cartDiscountAmount / (state.grossSubtotal - state.lineDiscountsTotal)

        val taxTotals = mutableMapOf<String, Double>()
        for (item in state.cartItems) {
            val ruleId = item.product.taxRateId ?: continue
            val rule = taxRuleCache.getOrPut(ruleId) { productRepository.getTaxRule(ruleId) } ?: continue
            val netLine = item.netSubtotal * (1 - discountRatio)
            val taxAmount = if (rule.inclusive) {
                netLine - (netLine / (1 + rule.ratePercent / 100.0))
            } else {
                netLine * (rule.ratePercent / 100.0)
            }
            taxTotals[ruleId] = (taxTotals[ruleId] ?: 0.0) + taxAmount
        }
        return taxTotals
    }

    // ---------- Hold / Resume ----------

    fun holdCurrentSale(label: String) {
        val state = _uiState.value
        if (state.cartItems.isEmpty()) return
        viewModelScope.launch {
            val taxLines = computeTaxLines()
            val held = SaleTransaction(
                items = state.cartItems,
                cartDiscount = state.cartDiscount,
                taxLines = taxLines,
                outletId = outletId,
                cashierId = cashierId,
                status = SaleStatus.HELD,
                heldLabel = label
            )
            salesRepository.saveHeldSale(held)
            clearCart()
            refreshHeldSales()
        }
    }

    fun resumeSale(sale: SaleTransaction) {
        _uiState.update {
            it.copy(cartItems = sale.items, cartDiscount = sale.cartDiscount)
        }
        viewModelScope.launch {
            salesRepository.deleteHeldSale(sale.id)
            refreshHeldSales()
        }
    }

    private fun refreshHeldSales() {
        viewModelScope.launch {
            val held = runCatching { salesRepository.getHeldSales(outletId) }.getOrDefault(emptyList())
            _uiState.update { it.copy(heldSales = held) }
        }
    }

    // ---------- Checkout / split payment ----------

    /**
     * Completes the sale with one or more payment splits. Cash and credit are
     * recorded immediately; card/QR splits are expected to already carry a
     * confirmed [PaymentSplit.reference] from the payment terminal / gateway
     * before this is called. Validates that payments cover the grand total,
     * except for CREDIT sales where a partial (or zero) upfront payment is
     * allowed since the balance is owed by the customer.
     */
    fun checkout(
        payments: List<PaymentSplit>,
        customerId: String? = null
    ) {
        viewModelScope.launch {
            _uiState.update { it.copy(checkoutInProgress = true, errorMessage = null) }
            val state = _uiState.value
            if (state.cartItems.isEmpty()) {
                _uiState.update {
                    it.copy(checkoutInProgress = false, errorMessage = "Cart is empty")
                }
                return@launch
            }

            val taxLines = computeTaxLines()
            val provisional = SaleTransaction(
                items = state.cartItems,
                cartDiscount = state.cartDiscount,
                taxLines = taxLines,
                payments = payments,
                customerId = customerId,
                outletId = outletId,
                cashierId = cashierId,
                status = SaleStatus.COMPLETED
            )

            val hasCredit = payments.any { it.method == PaymentMethod.CREDIT }
            if (!hasCredit && provisional.paidTotal < provisional.grandTotal - 0.005) {
                _uiState.update {
                    it.copy(
                        checkoutInProgress = false,
                        errorMessage = "Payment shortfall: RM %.2f still due".format(provisional.balanceDue)
                    )
                }
                return@launch
            }
            if (hasCredit && customerId == null) {
                _uiState.update {
                    it.copy(
                        checkoutInProgress = false,
                        errorMessage = "A customer must be selected for credit sales"
                    )
                }
                return@launch
            }

            val result = salesRepository.saveSale(provisional)
            result.fold(
                onSuccess = {
                    _uiState.update {
                        it.copy(
                            checkoutInProgress = false,
                            lastCompletedSale = provisional,
                            cartItems = emptyList(),
                            cartDiscount = null
                        )
                    }
                },
                onFailure = { e ->
                    _uiState.update {
                        it.copy(checkoutInProgress = false, errorMessage = e.message ?: "Checkout failed")
                    }
                }
            )
        }
    }

    fun dismissError() = _uiState.update { it.copy(errorMessage = null, lastScanError = null) }

    // ---------- Returns, refunds, exchanges ----------

    /**
     * Processes a return against an original sale. If [exchangeItems] is
     * supplied, their value is netted against the refund: a positive
     * [ReturnRecord.refundAmount] means money goes back to the customer,
     * while a shortfall (exchange items worth more than the return) should
     * be collected as an additional payment by the caller before calling this.
     */
    fun processReturn(
        originalSaleId: String,
        linesToReturn: List<ReturnLine>,
        exchangeItems: List<CartItem> = emptyList(),
        refundMethod: PaymentMethod?,
        staffId: String
    ) {
        viewModelScope.launch {
            val refundValue = linesToReturn.sumOf { it.refundAmount }
            val exchangeValue = exchangeItems.sumOf { it.netSubtotal }
            val netRefund = refundValue - exchangeValue

            val record = ReturnRecord(
                originalSaleId = originalSaleId,
                lines = linesToReturn,
                exchangeItems = exchangeItems,
                refundMethod = refundMethod,
                refundAmount = netRefund,
                staffId = staffId
            )
            salesRepository.saveReturn(record)
        }
    }
}
