import '../core/money.dart';

String _str(Map<String, dynamic> j, String key, [String fallback = '']) {
  final v = j[key];
  if (v == null) return fallback;
  return v.toString();
}

String? _strOrNull(Map<String, dynamic> j, String key) {
  final v = j[key];
  if (v == null) return null;
  final s = v.toString();
  return s.isEmpty ? null : s;
}

Map<String, dynamic> _map(Object? v) =>
    v is Map ? v.cast<String, dynamic>() : <String, dynamic>{};

List<Map<String, dynamic>> _mapList(Object? v) {
  if (v is! List) return const [];
  return v.map(_map).toList();
}

/// Result of `POST /auth/login` and `POST /auth/refresh`.
class AuthSession {
  final String accessToken;
  final String refreshToken;
  final String userId;
  final String email;
  final String name;
  final String? tenantId;
  final List<Map<String, dynamic>> memberships;

  const AuthSession({
    required this.accessToken,
    required this.refreshToken,
    this.userId = '',
    this.email = '',
    this.name = '',
    this.tenantId,
    this.memberships = const [],
  });

  factory AuthSession.fromJson(Map<String, dynamic> j) {
    final user = _map(j['user']);
    return AuthSession(
      accessToken: _str(j, 'accessToken'),
      refreshToken: _str(j, 'refreshToken'),
      userId: _str(user, 'id', _str(j, 'userId')),
      email: _str(user, 'email'),
      name: _str(user, 'name'),
      tenantId: _strOrNull(j, 'tenantId'),
      memberships: _mapList(j['memberships']),
    );
  }

  Map<String, dynamic> toJson() => {
        'accessToken': accessToken,
        'refreshToken': refreshToken,
        'user': {'id': userId, 'email': email, 'name': name},
        'tenantId': tenantId,
        'memberships': memberships,
      };
}

class TrialBalanceRow {
  final String accountCode;
  final String accountName;
  final String debit;
  final String credit;

  const TrialBalanceRow({
    required this.accountCode,
    required this.accountName,
    required this.debit,
    required this.credit,
  });

  factory TrialBalanceRow.fromJson(Map<String, dynamic> j) => TrialBalanceRow(
        accountCode: _str(j, 'accountCode'),
        accountName: _str(j, 'accountName'),
        debit: _str(j, 'debit', '0'),
        credit: _str(j, 'credit', '0'),
      );
}

class TrialBalance {
  final String asOf;
  final String currency;
  final List<TrialBalanceRow> rows;
  final String totalDebit;
  final String totalCredit;

  const TrialBalance({
    required this.asOf,
    required this.currency,
    required this.rows,
    required this.totalDebit,
    required this.totalCredit,
  });

  bool get isBalanced =>
      moneyDecimalEquals(totalDebit, totalCredit, currency: currency);

  factory TrialBalance.fromJson(Map<String, dynamic> j) => TrialBalance(
        asOf: _str(j, 'asOf'),
        currency: _str(j, 'currency', 'USD'),
        rows: _mapList(j['rows']).map(TrialBalanceRow.fromJson).toList(),
        totalDebit: _str(j, 'totalDebit', '0'),
        totalCredit: _str(j, 'totalCredit', '0'),
      );
}

class AppNotification {
  final String id;
  final String type;
  final String title;
  final String body;
  final String? readAt;
  final String? createdAt;

  const AppNotification({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    this.readAt,
    this.createdAt,
  });

  bool get isUnread => readAt == null || readAt!.isEmpty;

  factory AppNotification.fromJson(Map<String, dynamic> j) => AppNotification(
        id: _str(j, 'id'),
        type: _str(j, 'type'),
        title: _str(j, 'title'),
        body: _str(j, 'body'),
        readAt: _strOrNull(j, 'readAt'),
        createdAt: _strOrNull(j, 'createdAt'),
      );
}

class InvoiceSummary {
  final String id;
  final String number;
  final String customerName;
  final String total;
  final String netTotal;
  final String taxTotal;
  final String status;
  final String currency;

  const InvoiceSummary({
    required this.id,
    required this.number,
    required this.customerName,
    required this.total,
    required this.netTotal,
    required this.taxTotal,
    required this.status,
    required this.currency,
  });

  factory InvoiceSummary.fromJson(Map<String, dynamic> j,
          {String? idOverride}) =>
      InvoiceSummary(
        id: idOverride ?? _str(j, 'id'),
        number: _str(j, 'number'),
        customerName: _str(j, 'customerName'),
        total: _str(j, 'total', '0'),
        netTotal: _str(j, 'netTotal', '0'),
        taxTotal: _str(j, 'taxTotal', '0'),
        status: _str(j, 'status'),
        currency: _str(j, 'currency', 'USD'),
      );
}

class InvoiceLine {
  final String description;
  final String quantity;
  final String unitPrice;
  final String unitPriceMinor;
  final String lineTotal;
  final String lineTotalMinor;
  final String taxRatePercent;
  final String taxAmount;
  final String? accountId;

  const InvoiceLine({
    required this.description,
    required this.quantity,
    required this.unitPrice,
    this.unitPriceMinor = '',
    this.lineTotal = '',
    this.lineTotalMinor = '',
    this.taxRatePercent = '',
    this.taxAmount = '',
    this.accountId,
  });

  bool get hasTax =>
      taxAmount.isNotEmpty && !moneyDecimalEquals(taxAmount, '0') ||
      (taxRatePercent.isNotEmpty &&
          taxRatePercent != '0' &&
          !moneyDecimalEquals(taxRatePercent, '0', currency: ''));

  factory InvoiceLine.fromJson(Map<String, dynamic> j) => InvoiceLine(
        description: _str(j, 'description'),
        quantity: _str(j, 'quantity'),
        unitPrice: _str(j, 'unitPrice'),
        unitPriceMinor: _str(j, 'unitPriceMinor'),
        lineTotal: _str(j, 'lineTotal'),
        lineTotalMinor: _str(j, 'lineTotalMinor'),
        taxRatePercent: _str(j, 'taxRatePercent'),
        taxAmount: _str(j, 'taxAmount', _str(j, 'taxTotal')),
        accountId: _strOrNull(j, 'accountId'),
      );
}

class InvoiceDetail extends InvoiceSummary {
  final List<InvoiceLine> lines;
  final String? postingDate;
  final String? dueDate;

  const InvoiceDetail({
    required super.id,
    required super.number,
    required super.customerName,
    required super.total,
    required super.netTotal,
    required super.taxTotal,
    required super.status,
    required super.currency,
    required this.lines,
    this.postingDate,
    this.dueDate,
  });

  factory InvoiceDetail.fromJson(Map<String, dynamic> j) {
    final s = InvoiceSummary.fromJson(j);
    return InvoiceDetail(
      id: s.id,
      number: s.number,
      customerName: s.customerName,
      total: s.total,
      netTotal: s.netTotal,
      taxTotal: s.taxTotal,
      status: s.status,
      currency: s.currency,
      lines: _mapList(j['lines']).map(InvoiceLine.fromJson).toList(),
      postingDate: _strOrNull(j, 'postingDate'),
      dueDate: _strOrNull(j, 'dueDate'),
    );
  }
}

/// An open invoice/bill returned by `/payments/open-documents`.
class OpenDocument {
  final String id;
  final String number;
  final String counterpartyName;
  final String status;
  final String total;
  final String remaining;
  final String currency;
  final String type;

  const OpenDocument({
    required this.id,
    required this.number,
    required this.counterpartyName,
    required this.status,
    required this.total,
    required this.remaining,
    required this.currency,
    this.type = '',
  });

  factory OpenDocument.fromJson(Map<String, dynamic> j) => OpenDocument(
        id: _str(j, 'id'),
        number: _str(j, 'number'),
        counterpartyName: _str(j, 'counterpartyName'),
        status: _str(j, 'status'),
        total: _str(j, 'total', '0'),
        remaining: _str(j, 'remaining', _str(j, 'total', '0')),
        currency: _str(j, 'currency', 'USD'),
        type: _str(j, 'type'),
      );
}

class JournalEntrySummary {
  final String id;
  final String? number;
  final String? postingDate;
  final String? memo;
  final String status;
  final String? sourceModule;
  final String? sourceType;
  final String? currency;

  const JournalEntrySummary({
    required this.id,
    this.number,
    this.postingDate,
    this.memo,
    required this.status,
    this.sourceModule,
    this.sourceType,
    this.currency,
  });

  String get displayNumber =>
      (number != null && number!.isNotEmpty) ? number! : id;

  factory JournalEntrySummary.fromJson(Map<String, dynamic> j) =>
      JournalEntrySummary(
        id: _str(j, 'id'),
        number: _strOrNull(j, 'number'),
        postingDate: _strOrNull(j, 'postingDate'),
        memo: _strOrNull(j, 'memo'),
        status: _str(j, 'status'),
        sourceModule: _strOrNull(j, 'sourceModule'),
        sourceType: _strOrNull(j, 'sourceType'),
        currency: _strOrNull(j, 'currency'),
      );
}

class JournalLine {
  final String? accountId;
  final String description;
  final String debitMinor;
  final String creditMinor;
  final String? currency;

  const JournalLine({
    this.accountId,
    required this.description,
    required this.debitMinor,
    required this.creditMinor,
    this.currency,
  });

  factory JournalLine.fromJson(Map<String, dynamic> j) => JournalLine(
        accountId: _strOrNull(j, 'accountId'),
        description: _str(j, 'description'),
        debitMinor: _str(j, 'debitMinor', _str(j, 'debit', '0')),
        creditMinor: _str(j, 'creditMinor', _str(j, 'credit', '0')),
        currency: _strOrNull(j, 'currency'),
      );
}

class JournalDetail extends JournalEntrySummary {
  final List<JournalLine> lines;

  const JournalDetail({
    required super.id,
    super.number,
    super.postingDate,
    super.memo,
    required super.status,
    super.sourceModule,
    super.sourceType,
    super.currency,
    required this.lines,
  });

  BigInt get totalDebitMinor => sumMinorStrings(lines.map((l) => l.debitMinor));
  BigInt get totalCreditMinor =>
      sumMinorStrings(lines.map((l) => l.creditMinor));
  bool get isBalanced => totalDebitMinor == totalCreditMinor;

  factory JournalDetail.fromJson(Map<String, dynamic> j) {
    final s = JournalEntrySummary.fromJson(j);
    return JournalDetail(
      id: s.id,
      number: s.number,
      postingDate: s.postingDate,
      memo: s.memo,
      status: s.status,
      sourceModule: s.sourceModule,
      sourceType: s.sourceType,
      currency: s.currency,
      lines: _mapList(j['lines']).map(JournalLine.fromJson).toList(),
    );
  }
}
