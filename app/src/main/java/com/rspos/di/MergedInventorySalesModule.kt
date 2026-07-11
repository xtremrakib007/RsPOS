package com.rspos.di

import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.storage.FirebaseStorage
import com.rspos.accounting.repository.BankAccountRepository
import com.rspos.accounting.repository.CashBookRepository
import com.rspos.accounting.repository.CashFlowRepository
import com.rspos.accounting.repository.ExpenseRepository as AccountingExpenseRepository
import com.rspos.accounting.repository.IncomeRepository
import com.rspos.accounting.repository.PayablesRepository
import com.rspos.accounting.repository.ProfitLossRepository
import com.rspos.accounting.repository.ReceivablesRepository
import com.rspos.accounting.repository.SalesLedgerRepository
import com.rspos.cash.repository.CashDrawerReportRepository
import com.rspos.cash.repository.CashMovementRepository
import com.rspos.cash.repository.CashSessionRepository
import com.rspos.employee.repository.AttendanceRepository
import com.rspos.employee.repository.CommissionRepository
import com.rspos.employee.repository.EmployeeRepository
import com.rspos.employee.repository.LeaveRepository
import com.rspos.employee.repository.PerformanceReportRepository
import com.rspos.employee.repository.PermissionRepository
import com.rspos.employee.repository.ShiftSchedulingRepository
import com.rspos.integration.RealInventoryStockPort
import com.rspos.inventory.repository.BatchExpiryRepository
import com.rspos.inventory.repository.GoodsReceivingRepository
import com.rspos.inventory.repository.LowStockAlertRepository
import com.rspos.inventory.repository.PurchaseOrderRepository
import com.rspos.inventory.repository.StockAdjustmentRepository
import com.rspos.inventory.repository.StockMovementRepository
import com.rspos.inventory.repository.StockTransferRepository
import com.rspos.loyalty.repository.CouponRepository
import com.rspos.loyalty.repository.CustomerRewardsRepository
import com.rspos.loyalty.repository.GiftCardRepository
import com.rspos.loyalty.repository.LoyaltyPointsRepository
import com.rspos.loyalty.repository.MembershipRepository
import com.rspos.loyalty.repository.PromotionalPricingRepository
import com.rspos.opsreports.export.ReportExportRepository
import com.rspos.opsreports.repository.CustomerReportRepository
import com.rspos.opsreports.repository.ExpenseReportRepository
import com.rspos.opsreports.repository.InventoryReportRepository
import com.rspos.opsreports.repository.ProfitReportRepository
import com.rspos.opsreports.repository.SalesReportRepository
import com.rspos.opsreports.repository.StaffReportRepository
import com.rspos.opsreports.repository.SupplierReportRepository
import com.rspos.sales.repository.CreditSaleRepository
import com.rspos.sales.repository.InventoryStockPort
import com.rspos.sales.repository.QrPaymentRepository
import com.rspos.sales.repository.QuotationRepository
import com.rspos.sales.repository.ReturnsRepository
import com.rspos.sales.repository.SaleRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

/**
 * Hilt bindings for everything merged in from "Steps 19+20, phases 4-8"
 * (Inventory, Sales, Cash Register, Employee Management, Accounting, Loyalty
 * & Promotions, Reports v2). Same situation as MergedRepositoryModule: every
 * class here ships with a default-parameter constructor
 * (`firestore: FirebaseFirestore = FirebaseFirestore.getInstance()`), so it
 * all compiles and runs without this module, but wasn't reachable through
 * Hilt/hiltViewModel() until now. Two exceptions that are NOT optional and
 * would need a caller to supply manually otherwise:
 *   - SaleRepository, ReturnsRepository, QuotationRepository all require an
 *     [InventoryStockPort] with no default.
 *   - QuotationRepository additionally requires a [SaleRepository].
 *
 * NOTE ON MULTIPLE FIRESTORE PATH CONVENTIONS: this batch uses
 * `companies/{companyId}/branches/{branchId}/<collection>` paths throughout.
 * The original app uses `companies/{companyId}/<collection>` (no branch
 * level), and the earlier `com.rspos.branch` merge (steps13-15) used
 * root-level `branches`/`inventory`/`sales` collections. All three now
 * coexist un-reconciled - see MERGE_NOTES.md. Reconciling them is a real
 * data-model decision, not something to silently paper over here.
 */
@Module
@InstallIn(SingletonComponent::class)
abstract class MergedInventorySalesModule {

    @Binds
    @Singleton
    abstract fun bindInventoryStockPort(impl: RealInventoryStockPort): InventoryStockPort

    companion object {

        // ---------- Inventory ----------

        @Provides
        @Singleton
        fun provideLowStockAlertRepository(db: FirebaseFirestore): LowStockAlertRepository =
            LowStockAlertRepository(db)

        @Provides
        @Singleton
        fun provideStockMovementRepository(
            db: FirebaseFirestore,
            lowStockAlertRepository: LowStockAlertRepository
        ): StockMovementRepository = StockMovementRepository(db, lowStockAlertRepository)

        @Provides
        @Singleton
        fun provideBatchExpiryRepository(db: FirebaseFirestore): BatchExpiryRepository =
            BatchExpiryRepository(db)

        @Provides
        @Singleton
        fun providePurchaseOrderRepository(db: FirebaseFirestore): PurchaseOrderRepository =
            PurchaseOrderRepository(db)

        @Provides
        @Singleton
        fun provideStockAdjustmentRepository(
            db: FirebaseFirestore,
            stockMovementRepository: StockMovementRepository
        ): StockAdjustmentRepository = StockAdjustmentRepository(db, stockMovementRepository)

        @Provides
        @Singleton
        fun provideStockTransferRepository(
            db: FirebaseFirestore,
            stockMovementRepository: StockMovementRepository
        ): StockTransferRepository = StockTransferRepository(db, stockMovementRepository)

        @Provides
        @Singleton
        fun provideGoodsReceivingRepository(
            db: FirebaseFirestore,
            stockMovementRepository: StockMovementRepository,
            batchExpiryRepository: BatchExpiryRepository,
            purchaseOrderRepository: PurchaseOrderRepository
        ): GoodsReceivingRepository = GoodsReceivingRepository(
            db, stockMovementRepository, batchExpiryRepository, purchaseOrderRepository
        )

        @Provides
        @Singleton
        fun provideRealInventoryStockPort(
            stockMovementRepository: StockMovementRepository,
            batchExpiryRepository: BatchExpiryRepository
        ): RealInventoryStockPort = RealInventoryStockPort(stockMovementRepository, batchExpiryRepository)

        // ---------- Sales ----------

        @Provides
        @Singleton
        fun provideSaleRepository(
            db: FirebaseFirestore,
            inventoryStockPort: InventoryStockPort
        ): SaleRepository = SaleRepository(db, inventoryStockPort)

        @Provides
        @Singleton
        fun provideReturnsRepository(
            db: FirebaseFirestore,
            inventoryStockPort: InventoryStockPort
        ): ReturnsRepository = ReturnsRepository(db, inventoryStockPort)

        @Provides
        @Singleton
        fun provideQuotationRepository(
            db: FirebaseFirestore,
            saleRepository: SaleRepository
        ): QuotationRepository = QuotationRepository(db, saleRepository)

        @Provides
        @Singleton
        fun provideCreditSaleRepository(db: FirebaseFirestore): CreditSaleRepository =
            CreditSaleRepository(db)

        @Provides
        @Singleton
        fun provideQrPaymentRepository(db: FirebaseFirestore): QrPaymentRepository =
            QrPaymentRepository(db)

        // ---------- Cash Register ----------

        @Provides
        @Singleton
        fun provideCashMovementRepository(db: FirebaseFirestore): CashMovementRepository =
            CashMovementRepository(db)

        @Provides
        @Singleton
        fun provideCashSessionRepository(db: FirebaseFirestore): CashSessionRepository =
            CashSessionRepository(db)

        @Provides
        @Singleton
        fun provideCashDrawerReportRepository(
            db: FirebaseFirestore,
            movementRepository: CashMovementRepository
        ): CashDrawerReportRepository = CashDrawerReportRepository(db, movementRepository)

        // ---------- Employee Management ----------

        @Provides
        @Singleton
        fun provideEmployeeRepository(db: FirebaseFirestore): EmployeeRepository =
            EmployeeRepository(db)

        @Provides
        @Singleton
        fun provideAttendanceRepository(db: FirebaseFirestore): AttendanceRepository =
            AttendanceRepository(db)

        @Provides
        @Singleton
        fun provideLeaveRepository(db: FirebaseFirestore): LeaveRepository =
            LeaveRepository(db)

        @Provides
        @Singleton
        fun provideShiftSchedulingRepository(db: FirebaseFirestore): ShiftSchedulingRepository =
            ShiftSchedulingRepository(db)

        @Provides
        @Singleton
        fun provideCommissionRepository(db: FirebaseFirestore): CommissionRepository =
            CommissionRepository(db)

        @Provides
        @Singleton
        fun providePermissionRepository(db: FirebaseFirestore): PermissionRepository =
            PermissionRepository(db)

        @Provides
        @Singleton
        fun providePerformanceReportRepository(
            db: FirebaseFirestore,
            attendanceRepository: AttendanceRepository,
            commissionRepository: CommissionRepository
        ): PerformanceReportRepository =
            PerformanceReportRepository(db, attendanceRepository, commissionRepository)

        // ---------- Accounting ----------

        @Provides
        @Singleton
        fun provideIncomeRepository(db: FirebaseFirestore): IncomeRepository =
            IncomeRepository(db)

        @Provides
        @Singleton
        fun provideAccountingExpenseRepository(db: FirebaseFirestore): AccountingExpenseRepository =
            AccountingExpenseRepository(db)

        @Provides
        @Singleton
        fun provideCashBookRepository(db: FirebaseFirestore): CashBookRepository =
            CashBookRepository(db)

        @Provides
        @Singleton
        fun provideSalesLedgerRepository(db: FirebaseFirestore): SalesLedgerRepository =
            SalesLedgerRepository(db)

        @Provides
        @Singleton
        fun provideReceivablesRepository(db: FirebaseFirestore): ReceivablesRepository =
            ReceivablesRepository(db)

        @Provides
        @Singleton
        fun providePayablesRepository(db: FirebaseFirestore): PayablesRepository =
            PayablesRepository(db)

        @Provides
        @Singleton
        fun provideBankAccountRepository(db: FirebaseFirestore): BankAccountRepository =
            BankAccountRepository(db)

        @Provides
        @Singleton
        fun provideProfitLossRepository(
            db: FirebaseFirestore,
            salesLedgerRepository: SalesLedgerRepository,
            expenseRepository: AccountingExpenseRepository
        ): ProfitLossRepository = ProfitLossRepository(db, salesLedgerRepository, expenseRepository)

        @Provides
        @Singleton
        fun provideCashFlowRepository(
            db: FirebaseFirestore,
            cashBookRepository: CashBookRepository
        ): CashFlowRepository = CashFlowRepository(db, cashBookRepository)

        // ---------- Loyalty & Promotions ----------

        @Provides
        @Singleton
        fun provideMembershipRepository(db: FirebaseFirestore): MembershipRepository =
            MembershipRepository(db)

        @Provides
        @Singleton
        fun provideLoyaltyPointsRepository(db: FirebaseFirestore): LoyaltyPointsRepository =
            LoyaltyPointsRepository(db)

        @Provides
        @Singleton
        fun provideCouponRepository(db: FirebaseFirestore): CouponRepository =
            CouponRepository(db)

        @Provides
        @Singleton
        fun provideGiftCardRepository(db: FirebaseFirestore): GiftCardRepository =
            GiftCardRepository(db)

        @Provides
        @Singleton
        fun providePromotionalPricingRepository(db: FirebaseFirestore): PromotionalPricingRepository =
            PromotionalPricingRepository(db)

        @Provides
        @Singleton
        fun provideCustomerRewardsRepository(db: FirebaseFirestore): CustomerRewardsRepository =
            CustomerRewardsRepository(db)

        // ---------- Reports v2 (opsreports - Phase 8) ----------

        @Provides
        @Singleton
        fun provideSalesReportRepository(
            db: FirebaseFirestore,
            salesLedgerRepository: SalesLedgerRepository
        ): SalesReportRepository = SalesReportRepository(db, salesLedgerRepository)

        @Provides
        @Singleton
        fun provideInventoryReportRepository(db: FirebaseFirestore): InventoryReportRepository =
            InventoryReportRepository(db)

        @Provides
        @Singleton
        fun provideCustomerReportRepository(db: FirebaseFirestore): CustomerReportRepository =
            CustomerReportRepository(db)

        @Provides
        @Singleton
        fun provideSupplierReportRepository(db: FirebaseFirestore): SupplierReportRepository =
            SupplierReportRepository(db)

        @Provides
        @Singleton
        fun provideStaffReportRepository(
            db: FirebaseFirestore,
            attendanceRepository: AttendanceRepository,
            commissionRepository: CommissionRepository
        ): StaffReportRepository = StaffReportRepository(db, attendanceRepository, commissionRepository)

        @Provides
        @Singleton
        fun provideProfitReportRepository(
            db: FirebaseFirestore,
            salesLedgerRepository: SalesLedgerRepository,
            expenseRepository: AccountingExpenseRepository
        ): ProfitReportRepository = ProfitReportRepository(db, salesLedgerRepository, expenseRepository)

        @Provides
        @Singleton
        fun provideExpenseReportRepository(
            db: FirebaseFirestore,
            expenseRepository: AccountingExpenseRepository
        ): ExpenseReportRepository = ExpenseReportRepository(db, expenseRepository)

        @Provides
        @Singleton
        fun provideReportExportRepository(
            db: FirebaseFirestore,
            storage: FirebaseStorage
        ): ReportExportRepository = ReportExportRepository(db, storage)
    }
}
