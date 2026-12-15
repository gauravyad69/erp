import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:erp_mobile/src/models/models.dart';
import 'package:erp_mobile/src/repositories/erp_repository.dart';

/// A [HttpClientAdapter] that records requests and delegates responses
/// to a test handler, so Dio stacks can be exercised without network.
class FakeHttpAdapter implements HttpClientAdapter {
  FakeHttpAdapter(this.handler);

  final FutureOr<ResponseBody> Function(RequestOptions options) handler;
  final List<RequestOptions> requests = [];

  int countWhere(bool Function(RequestOptions) test) =>
      requests.where(test).length;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    return handler(options);
  }

  @override
  void close({bool force = false}) {}
}

ResponseBody jsonResponse(Object body, int statusCode) {
  return ResponseBody.fromString(
    jsonEncode(body),
    statusCode,
    headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    },
  );
}

AuthSession makeSession({
  String accessToken = 'old-access',
  String refreshToken = 'old-refresh',
  String tenantId = 'tenant-1',
  String email = 'admin@acme.test',
}) {
  return AuthSession(
    accessToken: accessToken,
    refreshToken: refreshToken,
    userId: 'user-1',
    email: email,
    name: 'Admin',
    tenantId: tenantId,
  );
}

Map<String, dynamic> sessionJson({
  required String accessToken,
  required String refreshToken,
  String tenantId = 'tenant-1',
  String email = 'admin@acme.test',
}) {
  return {
    'accessToken': accessToken,
    'refreshToken': refreshToken,
    'user': {'id': 'user-1', 'email': email, 'name': 'Admin'},
    'tenantId': tenantId,
    'memberships': [
      {'tenantId': tenantId, 'role': 'admin'},
    ],
  };
}

Map<String, dynamic> trialBalanceFixtureJson() => {
      'asOf': '2026-12-15',
      'currency': 'USD',
      'rows': [
        {
          'accountCode': '1010',
          'accountName': 'Cash',
          'debit': '1250.00',
          'credit': '0.00',
        },
        {
          'accountCode': '4000',
          'accountName': 'Revenue',
          'debit': '0.00',
          'credit': '1250.00',
        },
      ],
      'totalDebit': '1250.00',
      'totalCredit': '1250.00',
    };

List<Map<String, dynamic>> notificationsFixtureJson() => [
      {
        'id': 'n1',
        'type': 'sales.invoice.issued.v1',
        'title': 'Invoice INV-1 issued',
        'body': 'Invoice INV-1 was issued to Walk-in Customer.',
        'readAt': null,
        'createdAt': '2026-12-15T09:30:00.000Z',
      },
      {
        'id': 'n2',
        'type': 'payments.receipt.recorded.v1',
        'title': 'Receipt recorded',
        'body': 'Received 100.00 USD',
        'readAt': '2026-12-15T10:00:00.000Z',
        'createdAt': '2026-12-15T09:00:00.000Z',
      },
    ];

/// Parameterizable fake [ErpRepository] for widget tests. Records the
/// payloads/keys of mutating calls so tests can assert on them.
class FakeErpRepository implements ErpRepository {
  TrialBalance trialBalanceData;
  List<AppNotification> notificationsData;
  List<InvoiceSummary> invoicesData;
  List<OpenDocument> openDocumentsData;
  List<JournalEntrySummary> journalsData;
  Object? trialBalanceError;

  Map<String, dynamic>? lastCreateInvoicePayload;
  String? lastCreateInvoiceKey;
  Map<String, dynamic>? lastCreatePaymentPayload;
  String? lastCreatePaymentKey;

  FakeErpRepository({
    TrialBalance? trialBalanceData,
    List<AppNotification>? notificationsData,
    List<InvoiceSummary>? invoicesData,
    List<OpenDocument>? openDocumentsData,
    List<JournalEntrySummary>? journalsData,
    this.trialBalanceError,
  })  : trialBalanceData = trialBalanceData ??
            TrialBalance.fromJson(trialBalanceFixtureJson()),
        notificationsData = notificationsData ??
            notificationsFixtureJson().map(AppNotification.fromJson).toList(),
        invoicesData = invoicesData ?? const [],
        openDocumentsData = openDocumentsData ?? const [],
        journalsData = journalsData ?? const [];

  @override
  Future<TrialBalance> trialBalance() async {
    final error = trialBalanceError;
    if (error != null) throw error;
    return trialBalanceData;
  }

  @override
  Future<List<AppNotification>> notifications({int limit = 50}) async =>
      notificationsData;

  @override
  Future<List<InvoiceSummary>> invoices({int limit = 50}) async => invoicesData;

  @override
  Future<InvoiceDetail> invoiceDetail(String id) async {
    return InvoiceDetail.fromJson({
      'id': id,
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
  }

  @override
  Future<InvoiceDetail> createInvoice(
    Map<String, dynamic> payload, {
    required String idempotencyKey,
  }) async {
    lastCreateInvoicePayload = payload;
    lastCreateInvoiceKey = idempotencyKey;
    return InvoiceDetail.fromJson({
      'id': 'inv-123',
      'number': 'INV-123',
      'customerName': payload['customerName'] ?? '',
      'total': '0.00',
      'netTotal': '0.00',
      'taxTotal': '0.00',
      'status': 'posted',
      'currency': payload['currency'] ?? 'USD',
      'lines': const [],
    });
  }

  @override
  Future<List<OpenDocument>> openDocuments(
          {String direction = 'receipt'}) async =>
      openDocumentsData;

  @override
  Future<Map<String, dynamic>> createPayment(
    Map<String, dynamic> payload, {
    required String idempotencyKey,
  }) async {
    lastCreatePaymentPayload = payload;
    lastCreatePaymentKey = idempotencyKey;
    return {'id': 'pay-1', ...payload};
  }

  @override
  Future<List<JournalEntrySummary>> journals({int limit = 50}) async =>
      journalsData;

  @override
  Future<JournalDetail> journalDetail(String id) async {
    return JournalDetail.fromJson({
      'id': id,
      'number': 'JV-1',
      'postingDate': '2026-12-15',
      'memo': 'Invoice INV-1',
      'status': 'posted',
      'sourceModule': 'sales',
      'sourceType': 'invoice',
      'currency': 'USD',
      'lines': [
        {
          'accountId': 'acc-ar',
          'description': 'Invoice INV-1',
          'debitMinor': '5445',
          'creditMinor': '0',
          'currency': 'USD',
        },
        {
          'accountId': 'acc-rev',
          'description': 'Invoice INV-1',
          'debitMinor': '0',
          'creditMinor': '5445',
          'currency': 'USD',
        },
      ],
    });
  }
}
