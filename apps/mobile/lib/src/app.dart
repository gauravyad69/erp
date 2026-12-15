import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'providers.dart';
import 'screens/create_invoice_screen.dart';
import 'screens/dashboard_screen.dart';
import 'screens/invoice_detail_screen.dart';
import 'screens/invoices_screen.dart';
import 'screens/journal_detail_screen.dart';
import 'screens/journals_screen.dart';
import 'screens/login_screen.dart';
import 'screens/notifications_screen.dart';
import 'screens/payments_screen.dart';
import 'screens/record_receipt_screen.dart';
import 'theme.dart';
import 'widgets/common_widgets.dart';

/// Router with an auth guard: unauthenticated users are redirected to
/// `/login`, authenticated users away from it. While the stored
/// session is being restored the splash route is shown.
final routerProvider = Provider<GoRouter>((ref) {
  final notifier = ref.watch(authNotifierProvider.notifier);
  final router = GoRouter(
    refreshListenable: notifier.routerListenable,
    initialLocation: '/',
    redirect: (context, state) {
      final auth = notifier.currentState;
      if (auth.isLoading) {
        return state.matchedLocation == '/login' ? '/login' : null;
      }
      final loggedIn = auth.valueOrNull != null;
      final location = state.matchedLocation;
      if (!loggedIn && location != '/login') return '/login';
      if (loggedIn && location == '/login') return '/dashboard';
      if (loggedIn && location == '/') return '/dashboard';
      return null;
    },
    routes: [
      GoRoute(
        path: '/',
        builder: (context, state) => const _SplashScreen(),
      ),
      GoRoute(
        path: '/login',
        builder: (context, state) => const LoginScreen(),
      ),
      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) =>
            ShellScaffold(navigationShell: navigationShell),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/dashboard',
                builder: (context, state) => const DashboardScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/invoices',
                builder: (context, state) => const InvoicesScreen(),
                routes: [
                  GoRoute(
                    path: 'new',
                    builder: (context, state) => const CreateInvoiceScreen(),
                  ),
                  GoRoute(
                    path: ':id',
                    builder: (context, state) => InvoiceDetailScreen(
                      invoiceId: state.pathParameters['id'] ?? '',
                    ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/payments',
                builder: (context, state) => const PaymentsScreen(),
                routes: [
                  GoRoute(
                    path: 'record/:id',
                    builder: (context, state) => RecordReceiptScreen(
                      documentId: state.pathParameters['id'] ?? '',
                    ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/journals',
                builder: (context, state) => const JournalsScreen(),
                routes: [
                  GoRoute(
                    path: ':id',
                    builder: (context, state) => JournalDetailScreen(
                      journalId: state.pathParameters['id'] ?? '',
                    ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/notifications',
                builder: (context, state) => const NotificationsScreen(),
              ),
            ],
          ),
        ],
      ),
    ],
  );
  ref.onDispose(router.dispose);
  return router;
});

class _SplashScreen extends StatelessWidget {
  const _SplashScreen();

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: LoadingView(message: 'Loading ERP…'),
    );
  }
}

/// Bottom-navigation shell hosting Dashboard, Invoices, Payments,
/// Journals and Notifications.
class ShellScaffold extends StatelessWidget {
  final StatefulNavigationShell navigationShell;

  const ShellScaffold({super.key, required this.navigationShell});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: navigationShell,
      bottomNavigationBar: NavigationBar(
        selectedIndex: navigationShell.currentIndex,
        onDestinationSelected: (index) => navigationShell.goBranch(
          index,
          initialLocation: index == navigationShell.currentIndex,
        ),
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.dashboard_outlined),
            selectedIcon: Icon(Icons.dashboard),
            label: 'Dashboard',
          ),
          NavigationDestination(
            icon: Icon(Icons.receipt_long_outlined),
            selectedIcon: Icon(Icons.receipt_long),
            label: 'Invoices',
          ),
          NavigationDestination(
            icon: Icon(Icons.payments_outlined),
            selectedIcon: Icon(Icons.payments),
            label: 'Payments',
          ),
          NavigationDestination(
            icon: Icon(Icons.book_outlined),
            selectedIcon: Icon(Icons.book),
            label: 'Journals',
          ),
          NavigationDestination(
            icon: Icon(Icons.notifications_outlined),
            selectedIcon: Icon(Icons.notifications),
            label: 'Notifications',
          ),
        ],
      ),
    );
  }
}

class ERPApp extends ConsumerWidget {
  const ERPApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = ref.watch(routerProvider);
    return MaterialApp.router(
      title: 'ERP',
      debugShowCheckedModeBanner: false,
      theme: erpTheme(),
      routerConfig: router,
    );
  }
}
