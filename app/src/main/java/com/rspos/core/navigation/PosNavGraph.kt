package com.rspos.core.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import com.rspos.presentation.auth.CompanyCodeScreen
import com.rspos.presentation.auth.CompanyRegistrationScreen
import com.rspos.presentation.auth.ForgotPasswordScreen
import com.rspos.presentation.auth.LoginScreen
import com.rspos.presentation.cart.CartScreen
import com.rspos.presentation.checkout.CheckoutScreen
import com.rspos.presentation.history.OrderHistoryScreen
import com.rspos.presentation.products.ProductListScreen
import com.rspos.presentation.settings.SettingsScreen
import com.rspos.presentation.splash.SplashScreen
import com.rspos.pos.ui.BluetoothScannerPickerScreen
import com.rspos.pos.ui.CameraScannerScreen
import com.rspos.pos.ui.PosScreen
import com.rspos.pos.ui.ReturnRefundScreen
import com.rspos.pos.viewmodel.PosViewModel
import com.rspos.pos.viewmodel.SalesRepositoryHolder
import com.rspos.pos.viewmodel.SessionHolderViewModel

@Composable
fun PosNavGraph(navController: NavHostController) {
    NavHost(navController = navController, startDestination = Screen.Splash.route) {

        composable(Screen.Splash.route) {
            SplashScreen(
                onAuthenticated = {
                    navController.navigate(Screen.ProductList.route) {
                        popUpTo(Screen.Splash.route) { inclusive = true }
                    }
                },
                onUnauthenticated = {
                    navController.navigate(Screen.CompanyCode.route) {
                        popUpTo(Screen.Splash.route) { inclusive = true }
                    }
                }
            )
        }

        composable(Screen.CompanyCode.route) {
            CompanyCodeScreen(
                onVerified = { company ->
                    navController.navigate(
                        Screen.Login.createRoute(company.id, company.code, company.name)
                    )
                },
                onRegisterNewCompany = {
                    navController.navigate(Screen.CompanyRegistration.route)
                }
            )
        }

        composable(Screen.CompanyRegistration.route) {
            CompanyRegistrationScreen(
                onBack = { navController.popBackStack() },
                onRegistered = {
                    // New OWNER is now signed in -- clear the whole auth stack (code
                    // entry, registration form) so back-navigation can't return to it.
                    navController.navigate(Screen.ProductList.route) {
                        popUpTo(Screen.Splash.route) { inclusive = true }
                    }
                }
            )
        }

        composable(
            route = Screen.Login.route,
            arguments = listOf(
                navArgument("companyId") { type = NavType.StringType },
                navArgument("companyCode") { type = NavType.StringType },
                navArgument("companyName") { type = NavType.StringType }
            )
        ) {
            LoginScreen(
                onLoginSuccess = {
                    navController.navigate(Screen.ProductList.route) {
                        popUpTo(Screen.Splash.route) { inclusive = true }
                    }
                },
                onForgotPassword = { navController.navigate(Screen.ForgotPassword.route) }
            )
        }

        composable(Screen.ForgotPassword.route) {
            ForgotPasswordScreen(onBack = { navController.popBackStack() })
        }

        composable(Screen.ProductList.route) {
            ProductListScreen(
                onCartClick = { navController.navigate(Screen.Pos.route) },
                onSettingsClick = { navController.navigate(Screen.Settings.route) }
            )
        }

        composable(Screen.Cart.route) {
            CartScreen(
                onCheckoutClick = { navController.navigate(Screen.Checkout.route) },
                onBack = { navController.popBackStack() }
            )
        }

        composable(Screen.Checkout.route) {
            CheckoutScreen(
                onOrderComplete = {
                    navController.navigate(Screen.OrderHistory.route) {
                        popUpTo(Screen.ProductList.route)
                    }
                }
            )
        }

        composable(Screen.OrderHistory.route) {
            OrderHistoryScreen(onBack = { navController.popBackStack() })
        }

        composable(Screen.Settings.route) {
            SettingsScreen(
                onBack = { navController.popBackStack() },
                onLoggedOut = {
                    navController.navigate(Screen.CompanyCode.route) {
                        popUpTo(0) { inclusive = true }
                    }
                },
                onOpenPrinterSettings = { navController.navigate(Screen.PrinterSettings.route) },
                onOpenSuperAdmin = { navController.navigate(Screen.SuperAdminDashboard.route) }
            )
        }

        composable(Screen.PrinterSettings.route) {
            val receiptViewModel: com.rspos.receipt.viewmodel.ReceiptViewModel = hiltViewModel()
            com.rspos.receipt.ui.PrinterSettingsScreen(
                viewModel = receiptViewModel,
                onClose = { navController.popBackStack() }
            )
        }

        composable(Screen.SuperAdminDashboard.route) {
            val sessionHolder: SessionHolderViewModel = hiltViewModel()
            val session by sessionHolder.session.collectAsStateWithLifecycle()
            session?.let { currentSession ->
                com.rspos.superadmin.ui.SuperAdminDashboardScreen(
                    currentActorId = currentSession.uid,
                    onOpenAnalytics = { navController.navigate(Screen.SuperAdminAnalytics.route) }
                )
            }
        }

        composable(Screen.SuperAdminAnalytics.route) {
            com.rspos.superadmin.ui.AnalyticsScreen(onBack = { navController.popBackStack() })
        }

        // ---------- POS (merged from STFMPos steps 11-12) ----------

        composable(Screen.Pos.route) {
            val sessionHolder: SessionHolderViewModel = hiltViewModel()
            val session by sessionHolder.session.collectAsStateWithLifecycle()

            val currentSession = session
            if (currentSession == null) {
                // Session hasn't loaded from DataStore yet (should be near-instant after
                // Splash already required an authenticated session to reach this screen).
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
            } else {
                val posViewModel = hiltViewModel<PosViewModel, PosViewModel.Factory>(
                    creationCallback = { factory ->
                        // No separate "outlet/branch" concept was merged in yet -- companyId
                        // stands in as the single-outlet id for now. See MERGE_NOTES.md.
                        factory.create(outletId = currentSession.companyId, cashierId = currentSession.uid)
                    }
                )
                PosScreen(
                    viewModel = posViewModel,
                    onOpenCameraScanner = { navController.navigate(Screen.CameraScanner.route) },
                    onOpenBluetoothPicker = { navController.navigate(Screen.BluetoothScannerPicker.route) },
                    onOpenReturns = { navController.navigate(Screen.Returns.route) }
                )
            }
        }

        composable(Screen.CameraScanner.route) {
            val posEntry = remember(navController) { navController.getBackStackEntry(Screen.Pos.route) }
            val sessionHolder: SessionHolderViewModel = hiltViewModel(posEntry)
            val session by sessionHolder.session.collectAsStateWithLifecycle()
            session?.let { currentSession ->
                val posViewModel = hiltViewModel<PosViewModel, PosViewModel.Factory>(
                    viewModelStoreOwner = posEntry,
                    creationCallback = { factory ->
                        factory.create(outletId = currentSession.companyId, cashierId = currentSession.uid)
                    }
                )
                CameraScannerScreen(
                    onBarcodeScanned = { barcode ->
                        posViewModel.onBarcodeScanned(barcode)
                        navController.popBackStack()
                    },
                    onClose = { navController.popBackStack() }
                )
            }
        }

        composable(Screen.BluetoothScannerPicker.route) {
            val posEntry = remember(navController) { navController.getBackStackEntry(Screen.Pos.route) }
            val sessionHolder: SessionHolderViewModel = hiltViewModel(posEntry)
            val session by sessionHolder.session.collectAsStateWithLifecycle()
            session?.let { currentSession ->
                val posViewModel = hiltViewModel<PosViewModel, PosViewModel.Factory>(
                    viewModelStoreOwner = posEntry,
                    creationCallback = { factory ->
                        factory.create(outletId = currentSession.companyId, cashierId = currentSession.uid)
                    }
                )
                BluetoothScannerPickerScreen(
                    onConnected = { /* status text only; scanner keeps streaming via onScan */ },
                    onScan = { barcode -> posViewModel.onBarcodeScanned(barcode) },
                    onClose = { navController.popBackStack() }
                )
            }
        }

        composable(Screen.Returns.route) {
            val sessionHolder: SessionHolderViewModel = hiltViewModel()
            val session by sessionHolder.session.collectAsStateWithLifecycle()
            val salesRepoHolder: SalesRepositoryHolder = hiltViewModel()
            session?.let { currentSession ->
                val posViewModel = hiltViewModel<PosViewModel, PosViewModel.Factory>(
                    creationCallback = { factory ->
                        factory.create(outletId = currentSession.companyId, cashierId = currentSession.uid)
                    }
                )
                ReturnRefundScreen(
                    salesRepository = salesRepoHolder.salesRepository,
                    staffId = currentSession.uid,
                    onSubmit = { originalSaleId, lines, exchangeItems, refundMethod ->
                        posViewModel.processReturn(
                            originalSaleId = originalSaleId,
                            linesToReturn = lines,
                            exchangeItems = exchangeItems,
                            refundMethod = refundMethod,
                            staffId = currentSession.uid
                        )
                        navController.popBackStack()
                    },
                    onClose = { navController.popBackStack() }
                )
            }
        }
    }
}
