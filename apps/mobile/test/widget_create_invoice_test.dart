import 'package:erp_mobile/src/providers.dart';
import 'package:erp_mobile/src/screens/create_invoice_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'fakes.dart';

void main() {
  testWidgets(
    'create invoice submits decimal-string lines with an idempotency key',
    (tester) async {
      tester.view.physicalSize = const Size(800, 1800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final repo = FakeErpRepository();
      final router = GoRouter(
        initialLocation: '/invoices/new',
        routes: [
          GoRoute(
            path: '/invoices/new',
            builder: (context, state) => const CreateInvoiceScreen(),
          ),
          GoRoute(
            path: '/invoices/:id',
            builder: (context, state) => Scaffold(
              body: Text('Invoice detail ${state.pathParameters['id']}'),
            ),
          ),
        ],
      );
      addTearDown(router.dispose);

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            erpRepositoryProvider.overrideWithValue(repo),
          ],
          child: MaterialApp.router(routerConfig: router),
        ),
      );
      await tester.pumpAndSettle();

      await tester.enterText(
        find.byKey(const ValueKey('customer-field')),
        'Walk-in Customer',
      );
      await tester.enterText(
        find.byKey(const ValueKey('line-0-description')),
        'Widget',
      );
      await tester.enterText(
        find.byKey(const ValueKey('line-0-quantity')),
        '2',
      );
      await tester.enterText(
        find.byKey(const ValueKey('line-0-unit-price')),
        '24.75',
      );
      await tester.enterText(
        find.byKey(const ValueKey('line-0-tax')),
        '10',
      );
      await tester.ensureVisible(
        find.byKey(const ValueKey('create-invoice-button')),
      );
      await tester.tap(find.byKey(const ValueKey('create-invoice-button')));
      await tester.pumpAndSettle();

      expect(repo.lastCreateInvoiceKey, isNotNull);
      expect(repo.lastCreateInvoiceKey, isNotEmpty);
      final payload = repo.lastCreateInvoicePayload!;
      expect(payload['customerName'], 'Walk-in Customer');
      expect(payload['currency'], 'USD');
      final lines = payload['lines'] as List;
      expect(lines, hasLength(1));
      expect(lines.first['quantity'], '2');
      expect(lines.first['unitPrice'], '24.75');
      expect(lines.first['accountCode'], '4000');
      expect(lines.first['taxRatePercent'], '10');
      expect(find.text('Invoice detail inv-123'), findsOneWidget);
    },
  );
}
