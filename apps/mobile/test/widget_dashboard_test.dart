import 'package:erp_mobile/src/app.dart';
import 'package:erp_mobile/src/core/api_exception.dart';
import 'package:erp_mobile/src/core/token_store.dart';
import 'package:erp_mobile/src/providers.dart';
import 'package:erp_mobile/src/screens/dashboard_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fakes.dart';

void main() {
  AuthNotifier loggedInNotifier() {
    return AuthNotifier(
      tokenStore: InMemoryTokenStore(makeSession()),
      loginFn: (e, p) async => makeSession(email: e),
      logoutFn: (_) async {},
      initialSession: makeSession(),
    );
  }

  testWidgets('dashboard renders trial-balance totals from fixture JSON',
      (tester) async {
    final repo = FakeErpRepository();
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          erpRepositoryProvider.overrideWithValue(repo),
          authNotifierProvider.overrideWith((ref) => loggedInNotifier()),
        ],
        child: const MaterialApp(home: DashboardScreen()),
      ),
    );
    await tester.pumpAndSettle();

    // Summary cards + balanced indicator (decimal strings formatted
    // without any double arithmetic).
    expect(find.textContaining('1,250.00 USD'), findsWidgets);
    expect(find.textContaining('Balanced'), findsOneWidget);
    expect(find.textContaining('Total debits'), findsOneWidget);
    expect(find.textContaining('Total credits'), findsOneWidget);

    // Per-account rows.
    expect(find.textContaining('1010'), findsWidgets);
    expect(find.textContaining('Cash'), findsOneWidget);
    expect(find.textContaining('4000'), findsWidgets);
    expect(find.textContaining('Revenue'), findsOneWidget);

    // Notifications preview.
    expect(find.text('Invoice INV-1 issued'), findsOneWidget);
    expect(find.text('Receipt recorded'), findsOneWidget);
  });

  testWidgets('dashboard shows an error state with retry', (tester) async {
    final repo = FakeErpRepository(
      trialBalanceError: const ApiException('Trial balance unavailable'),
    );
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          erpRepositoryProvider.overrideWithValue(repo),
          authNotifierProvider.overrideWith((ref) => loggedInNotifier()),
        ],
        child: const MaterialApp(home: DashboardScreen()),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Trial balance unavailable'), findsOneWidget);
    expect(find.text('Retry'), findsWidgets);
  });

  testWidgets('auth guard redirects unauthenticated users to login',
      (tester) async {
    final repo = FakeErpRepository();
    final notifier = AuthNotifier(
      tokenStore: InMemoryTokenStore(),
      loginFn: (e, p) async => makeSession(email: e),
      logoutFn: (_) async {},
    );
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          erpRepositoryProvider.overrideWithValue(repo),
          tokenStoreProvider.overrideWithValue(InMemoryTokenStore()),
          authNotifierProvider.overrideWith((ref) => notifier),
        ],
        child: const ERPApp(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Log in'), findsOneWidget);
    expect(find.byKey(const ValueKey('email-field')), findsOneWidget);
  });

  testWidgets('auth guard sends logged-in users to the dashboard shell',
      (tester) async {
    final repo = FakeErpRepository();
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          erpRepositoryProvider.overrideWithValue(repo),
          authNotifierProvider.overrideWith((ref) => loggedInNotifier()),
        ],
        child: const ERPApp(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Dashboard'), findsWidgets);
    expect(find.byType(NavigationBar), findsOneWidget);
    expect(find.text('Invoices'), findsOneWidget);
    expect(find.text('Payments'), findsOneWidget);
    expect(find.text('Journals'), findsOneWidget);
    expect(find.text('Notifications'), findsWidgets);
  });
}
