import 'package:dio/dio.dart';

import '../core/api_exception.dart';
import '../models/models.dart';

/// The ERP data API used by the screens. Implementations may be faked
/// in tests (see `test/fakes.dart`).
abstract class ErpRepository {
  Future<TrialBalance> trialBalance();
  Future<List<AppNotification>> notifications({int limit = 50});
  Future<List<InvoiceSummary>> invoices({int limit = 50});
  Future<InvoiceDetail> invoiceDetail(String id);
  Future<InvoiceDetail> createInvoice(
    Map<String, dynamic> payload, {
    required String idempotencyKey,
  });
  Future<List<OpenDocument>> openDocuments({String direction = 'receipt'});
  Future<Map<String, dynamic>> createPayment(
    Map<String, dynamic> payload, {
    required String idempotencyKey,
  });
  Future<List<JournalEntrySummary>> journals({int limit = 50});
  Future<JournalDetail> journalDetail(String id);
}

/// Unauthenticated auth endpoints (`/auth/login|refresh|logout`),
/// called through a plain Dio so they never enter the refresh flow.
class AuthApi {
  final Dio _dio;

  AuthApi(this._dio);

  Future<AuthSession> login(String email, String password) async {
    try {
      final resp = await _dio.post<dynamic>(
        '/auth/login',
        data: <String, dynamic>{'email': email, 'password': password},
      );
      return AuthSession.fromJson(_asMap(resp.data));
    } on DioException catch (e) {
      throw apiExceptionFromDio(e);
    }
  }

  Future<AuthSession> refresh(String refreshToken) async {
    final resp = await _dio.post<dynamic>(
      '/auth/refresh',
      data: <String, dynamic>{'refreshToken': refreshToken},
    );
    return AuthSession.fromJson(_asMap(resp.data));
  }

  Future<void> logout(String refreshToken) async {
    await _dio.post<dynamic>(
      '/auth/logout',
      data: <String, dynamic>{'refreshToken': refreshToken},
    );
  }
}

Map<String, dynamic> _asMap(Object? data) =>
    data is Map ? data.cast<String, dynamic>() : <String, dynamic>{};

List<Map<String, dynamic>> _asList(Object? data) {
  if (data is! List) return const [];
  return data
      .map((e) => e is Map ? e.cast<String, dynamic>() : <String, dynamic>{})
      .toList();
}

/// [ErpRepository] backed by the authenticated Dio instance
/// (Bearer + tenant headers and silent refresh are added by
/// `AuthInterceptor`).
class DioErpRepository implements ErpRepository {
  final Dio _dio;

  DioErpRepository(this._dio);

  Future<dynamic> _get(
    String path, {
    Map<String, dynamic>? queryParameters,
  }) async {
    try {
      final resp = await _dio.get<dynamic>(
        path,
        queryParameters: queryParameters,
      );
      return resp.data;
    } on DioException catch (e) {
      throw apiExceptionFromDio(e);
    }
  }

  Future<dynamic> _post(
    String path, {
    required Object? data,
    String? idempotencyKey,
  }) async {
    try {
      final resp = await _dio.post<dynamic>(
        path,
        data: data,
        options: idempotencyKey == null
            ? null
            : Options(headers: {'Idempotency-Key': idempotencyKey}),
      );
      return resp.data;
    } on DioException catch (e) {
      throw apiExceptionFromDio(e);
    }
  }

  @override
  Future<TrialBalance> trialBalance() async =>
      TrialBalance.fromJson(_asMap(await _get('/accounting/trial-balance')));

  @override
  Future<List<AppNotification>> notifications({int limit = 50}) async {
    final data = await _get(
      '/notifications',
      queryParameters: {'limit': limit},
    );
    return _asList(data).map(AppNotification.fromJson).toList();
  }

  @override
  Future<List<InvoiceSummary>> invoices({int limit = 50}) async {
    final data = await _get(
      '/sales/invoices',
      queryParameters: {'limit': limit},
    );
    return _asList(data).map((j) => InvoiceSummary.fromJson(j)).toList();
  }

  @override
  Future<InvoiceDetail> invoiceDetail(String id) async =>
      InvoiceDetail.fromJson(_asMap(await _get('/sales/invoices/$id')));

  @override
  Future<InvoiceDetail> createInvoice(
    Map<String, dynamic> payload, {
    required String idempotencyKey,
  }) async =>
      InvoiceDetail.fromJson(
        _asMap(
          await _post(
            '/sales/invoices',
            data: payload,
            idempotencyKey: idempotencyKey,
          ),
        ),
      );

  @override
  Future<List<OpenDocument>> openDocuments({
    String direction = 'receipt',
  }) async {
    final data = await _get(
      '/payments/open-documents',
      queryParameters: {'direction': direction},
    );
    return _asList(data).map(OpenDocument.fromJson).toList();
  }

  @override
  Future<Map<String, dynamic>> createPayment(
    Map<String, dynamic> payload, {
    required String idempotencyKey,
  }) async =>
      _asMap(
        await _post(
          '/payments',
          data: payload,
          idempotencyKey: idempotencyKey,
        ),
      );

  @override
  Future<List<JournalEntrySummary>> journals({int limit = 50}) async {
    final data = await _get(
      '/accounting/journal-entries',
      queryParameters: {'limit': limit},
    );
    return _asList(data).map(JournalEntrySummary.fromJson).toList();
  }

  @override
  Future<JournalDetail> journalDetail(String id) async =>
      JournalDetail.fromJson(
        _asMap(await _get('/accounting/journal-entries/$id')),
      );
}
