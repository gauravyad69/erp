import 'dart:async';

import 'package:dio/dio.dart';

import '../config.dart';
import '../models/models.dart';
import 'token_store.dart';

/// Builds a plain (unauthenticated) Dio instance. Used for the
/// `/auth/*` endpoints and for the refresh call itself, so those
/// requests never trigger the refresh interceptor recursively.
Dio buildPlainDio(String baseUrl) {
  return Dio(
    BaseOptions(
      baseUrl: normalizeBaseUrl(baseUrl),
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 20),
      contentType: Headers.jsonContentType,
      responseType: ResponseType.json,
    ),
  );
}

bool _isAuthPath(String path) =>
    path.contains('/auth/login') ||
    path.contains('/auth/refresh') ||
    path.contains('/auth/logout');

/// Dio interceptor that:
///  * attaches `Authorization: Bearer …` and `X-Tenant-Id` headers from
///    the stored session,
///  * on a 401 performs a **single-flight** token refresh (concurrent
///    401s share one in-flight `POST /auth/refresh`) and then retries
///    the original request exactly once with the new access token,
///  * if the refresh fails, signs the user out via [onSignedOut] and
///    propagates the original error.
class AuthInterceptor extends Interceptor {
  AuthInterceptor({
    required this.tokenStore,
    required this.refreshDio,
    required this.onRefreshed,
    required this.onSignedOut,
  });

  final TokenStore tokenStore;
  final Dio refreshDio;
  final Future<void> Function(AuthSession session) onRefreshed;
  final Future<void> Function() onSignedOut;

  /// The authenticated Dio instance this interceptor belongs to.
  /// Assigned right after construction so failed requests can be
  /// retried through the full interceptor chain (`dio.fetch`).
  late Dio dio;

  static const String retriedKey = 'auth_retried';

  Completer<AuthSession?>? _inFlightRefresh;

  @override
  Future<void> onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    if (!_isAuthPath(options.path)) {
      final session = await tokenStore.readSession();
      if (session != null && session.accessToken.isNotEmpty) {
        options.headers['Authorization'] = 'Bearer ${session.accessToken}';
        final tenantId = session.tenantId;
        if (tenantId != null && tenantId.isNotEmpty) {
          options.headers['X-Tenant-Id'] = tenantId;
        }
      }
    }
    handler.next(options);
  }

  @override
  Future<void> onError(
    DioException err,
    ErrorInterceptorHandler handler,
  ) async {
    final options = err.requestOptions;
    final alreadyRetried = options.extra[retriedKey] == true;
    if (err.response?.statusCode != 401 ||
        alreadyRetried ||
        _isAuthPath(options.path)) {
      handler.next(err);
      return;
    }

    final session = await tokenStore.readSession();
    final refreshToken = session?.refreshToken ?? '';
    if (refreshToken.isEmpty) {
      handler.next(err);
      return;
    }

    AuthSession? refreshed;
    try {
      refreshed = await _refreshSingleFlight(refreshToken);
    } catch (_) {
      refreshed = null;
    }

    if (refreshed == null || refreshed.accessToken.isEmpty) {
      await onSignedOut();
      handler.next(err);
      return;
    }

    // Retry the original request exactly once with the new token.
    try {
      options.extra[retriedKey] = true;
      options.headers['Authorization'] = 'Bearer ${refreshed.accessToken}';
      final tenantId = refreshed.tenantId;
      if (tenantId != null && tenantId.isNotEmpty) {
        options.headers['X-Tenant-Id'] = tenantId;
      }
      final response = await dio.fetch<dynamic>(options);
      handler.resolve(response);
    } on DioException catch (e) {
      handler.next(e);
    } catch (_) {
      handler.next(err);
    }
  }

  /// Ensures only one refresh request is in flight at a time; every
  /// concurrent caller awaits the same future. The stored session is
  /// updated (and [onRefreshed] notified) before waiters resume, so a
  /// request that starts after the refresh picks up the new token.
  Future<AuthSession?> _refreshSingleFlight(String refreshToken) {
    final existing = _inFlightRefresh;
    if (existing != null) return existing.future;

    final completer = Completer<AuthSession?>();
    _inFlightRefresh = completer;

    () async {
      try {
        final resp = await refreshDio.post<dynamic>(
          '/auth/refresh',
          data: <String, dynamic>{'refreshToken': refreshToken},
        );
        final data = resp.data;
        if (data is! Map) {
          if (!completer.isCompleted) completer.complete(null);
          return;
        }
        final session = AuthSession.fromJson(data.cast<String, dynamic>());
        if (session.accessToken.isEmpty || session.refreshToken.isEmpty) {
          if (!completer.isCompleted) completer.complete(null);
          return;
        }
        await tokenStore.saveSession(session);
        await onRefreshed(session);
        if (!completer.isCompleted) completer.complete(session);
      } catch (_) {
        if (!completer.isCompleted) completer.complete(null);
      } finally {
        if (identical(_inFlightRefresh, completer)) {
          _inFlightRefresh = null;
        }
      }
    }();

    return completer.future;
  }
}
