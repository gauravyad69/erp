import 'package:erp_mobile/src/models/models.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fakes.dart';

void main() {
  group('API model parsing', () {
    test('auth session from login JSON round-trips', () {
      final session = AuthSession.fromJson(sessionJson(
        accessToken: 'a1',
        refreshToken: 'r1',
      ));
      expect(session.accessToken, 'a1');
      expect(session.tenantId, 'tenant-1');
      expect(session.email, 'admin@acme.test');
      final restored = AuthSession.fromJson(session.toJson());
      expect(restored.refreshToken, 'r1');
      expect(restored.userId, 'user-1');
    });

    test('trial balance parses decimal strings and detects balance', () {
      final tb = TrialBalance.fromJson(trialBalanceFixtureJson());
      expect(tb.currency, 'USD');
      expect(tb.rows, hasLength(2));
      expect(tb.rows.first.accountCode, '1010');
      expect(tb.totalDebit, '1250.00');
      expect(tb.isBalanced, isTrue);

      final unbalanced = TrialBalance.fromJson({
        ...trialBalanceFixtureJson(),
        'totalCredit': '1249.99',
      });
      expect(unbalanced.isBalanced, isFalse);
    });

    test('notifications expose unread state', () {
      final items =
          notificationsFixtureJson().map(AppNotification.fromJson).toList();
      expect(items.first.isUnread, isTrue);
      expect(items.last.isUnread, isFalse);
    });

    test('invoice detail parses lines incl. tax fields', () {
      final inv = InvoiceDetail.fromJson({
        'id': 'inv-1',
        'number': 'INV-1',
        'customerName': 'Walk-in Customer',
        'total': '54.45',
        'netTotal': '49.50',
        'taxTotal': '4.95',
        'status': 'posted',
        'currency': 'USD',
        'lines': [
          {
            'description': 'Widget',
            'quantity': '2',
            'unitPrice': '24.75',
            'unitPriceMinor': '2475',
            'lineTotal': '49.50',
            'lineTotalMinor': '4950',
            'taxRatePercent': '10',
            'taxAmount': '4.95',
          },
        ],
      });
      expect(inv.lines, hasLength(1));
      expect(inv.lines.first.unitPrice, '24.75');
      expect(inv.lines.first.taxRatePercent, '10');
      expect(inv.lines.first.hasTax, isTrue);
    });

    test('journal detail keeps minor strings and sums them exactly', () {
      final j = JournalDetail.fromJson({
        'id': 'j1',
        'number': 'JV-1',
        'postingDate': '2026-12-15',
        'memo': 'Invoice INV-1',
        'status': 'posted',
        'sourceModule': 'sales',
        'sourceType': 'invoice',
        'lines': [
          {'description': 'AR', 'debitMinor': '5445', 'creditMinor': '0'},
          {'description': 'Revenue', 'debitMinor': '0', 'creditMinor': '5445'},
        ],
      });
      expect(j.totalDebitMinor, BigInt.from(5445));
      expect(j.isBalanced, isTrue);
      expect(j.displayNumber, 'JV-1');
    });

    test('open document parses remaining balance', () {
      final doc = OpenDocument.fromJson({
        'id': 'inv-9',
        'number': 'INV-9',
        'counterpartyName': 'Acme',
        'status': 'partially_paid',
        'total': '200.00',
        'remaining': '50.00',
        'currency': 'USD',
      });
      expect(doc.remaining, '50.00');
      expect(doc.counterpartyName, 'Acme');
    });
  });
}
