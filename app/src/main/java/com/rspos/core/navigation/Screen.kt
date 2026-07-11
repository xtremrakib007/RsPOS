package com.rspos.core.navigation

import android.net.Uri

sealed class Screen(val route: String) {
    data object Splash : Screen("splash")
    data object CompanyCode : Screen("company_code")
    data object CompanyRegistration : Screen("company_registration")

    data object Login : Screen("login/{companyId}/{companyCode}/{companyName}") {
        fun createRoute(companyId: String, companyCode: String, companyName: String) =
            "login/${Uri.encode(companyId)}/${Uri.encode(companyCode)}/${Uri.encode(companyName)}"
    }

    data object ForgotPassword : Screen("forgot_password")

    data object ProductList : Screen("products")
    data object Cart : Screen("cart")
    data object Checkout : Screen("checkout")
    data object OrderHistory : Screen("history")
    data object Settings : Screen("settings")

    // POS (merged from STFMPos steps 11-12): search/scan/cart/payment in one screen.
    data object Pos : Screen("pos")
    data object CameraScanner : Screen("pos/scan/camera")
    data object BluetoothScannerPicker : Screen("pos/scan/bluetooth")
    data object Returns : Screen("pos/returns")

    // Previously unreachable: composables existed but had no route at all.
    data object PrinterSettings : Screen("settings/printers")
    data object SuperAdminDashboard : Screen("superadmin")
    data object SuperAdminAnalytics : Screen("superadmin/analytics")
}
