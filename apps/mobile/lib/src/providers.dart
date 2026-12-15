import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'config.dart';
import 'core/api_exception.dart';
import 'core/auth_interceptor.dart';
import 'core/token_store.dart';
import 'models/models.dart';
import 'repositories/erp_repository.dart';

class _AuthChangeNotifier extends ChangeNotifier {
  void emitChange() => notifyListeners();
}

final appConfigProvider = Provider<AppConfig>(
  (ref) => AppConfig.fromEnv(),
);

final tokenStoreProvider = Provider<TokenStore>(
  (ref) => SecureTokenStore(),
);

/// Plain Dio for `/auth/*` calls (login/refresh/logout).
final plainDioProvider = Provider<Dio>((ref) {
  final dio = buildPlainDio(ref.watch(appConfigProvider).apiBaseUrl);
  ref.onDispose(dio.close);
  return dio;
});

final authApiProvider = Provider<AuthApi>(
  (ref) => AuthApi(ref.watch(plainDioProvider)),
);

/// Generates a unique idempotency key for mutating requests. One key is
/// created per form/submission, so retrying after an error reuses it.
String newIdempotencyKey() {
  final random = Random.secure();
  final bytes = Uint8List.fromList(
    List<int>.generate(16, (_) => random.nextInt(256)),
  );
  final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  return '${DateTime.now().microsecondsSinceEpoch.toRadixString(16)}-$hex';
}

/// Holds the authenticated session. Restores it from [TokenStore] on
/// startup, exposes a [routerListenable] for go_router redirects, and
/// receives refresh/sign-out events from `AuthInterceptor`.
class AuthNotifier extends StateNotifier<AsyncValue<AuthSession?>> {
  AuthNotifier({
    required TokenStore tokenStore,
    required Future<AuthSession> Function(String email, String password)
        loginFn,
    required Future<void> Function(String refreshToken) logoutFn,
    AuthSession? initialSession,
  })  : _tokenStore = tokenStore,
        _loginFn = loginFn,
        _logoutFn = logoutFn,
        super(
          initialSession != null
              ? AsyncData<AuthSession?>(initialSession)
              : const AsyncLoading<AuthSession?>(),
        ) {
    _routerChange = _AuthChangeNotifier();
    if (initialSession == null) {
      _restore();
    }
  }

  final TokenStore _tokenStore;
  final Future<AuthSession> Function(String, String) _loginFn;
  final Future<void> Function(String) _logoutFn;

  late final _AuthChangeNotifier _routerChange;

  /// Current auth state, exposed for the router guard without
  /// reaching for the protected notifier `state`.
  AsyncValue<AuthSession?> get currentState => state;

  /// Notifies listeners (go_router) whenever the session changes.
  Listenable get routerListenable => _routerChange;

  AuthSession? get session => state.valueOrNull;

  void _emit(AsyncValue<AuthSession?> value) {
    state = value;
    _routerChange.emitChange();
  }

  Future<void> _restore() async {
    try {
      final saved = await _tokenStore.readSession();
      _emit(AsyncData<AuthSession?>(saved));
    } catch (_) {
      _emit(const AsyncData<AuthSession?>(null));
    }
  }

  /// Logs in, persists the session and returns it. Throws
  /// [ApiException] (with a readable message, incl. HTTP 429) on
  /// failure so the login screen can display it.
  Future<AuthSession> login(String email, String password) async {
    try {
      final result = await _loginFn(email, password);
      await _tokenStore.saveSession(result);
      _emit(AsyncData<AuthSession?>(result));
      return result;
    } on ApiException {
      _emit(const AsyncData<AuthSession?>(null));
      rethrow;
    } catch (e) {
      _emit(const AsyncData<AuthSession?>(null));
      throw ApiException('Login failed. Please try again.');
    }
  }

  /// Revokes the refresh token (best effort), clears the stored
  /// session and returns to the unauthenticated state.
  Future<void> logout() async {
    final refreshToken = session?.refreshToken ?? '';
    await _tokenStore.clear();
    _emit(const AsyncData<AuthSession?>(null));
    if (refreshToken.isNotEmpty) {
      try {
        await _logoutFn(refreshToken);
      } catch (_) {
        // Revocation is best-effort; the local session is already gone.
      }
    }
  }

  /// Called by `AuthInterceptor` after a successful silent refresh.
  Future<void> handleRefreshed(AuthSession refreshed) async {
    await _tokenStore.saveSession(refreshed);
    _emit(AsyncData<AuthSession?>(refreshed));
  }

  /// Called by `AuthInterceptor` when a refresh fails: drop the
  /// session so the router redirects to `/login`.
  Future<void> handleSignedOut() async {
    await _tokenStore.clear();
    if (session != null || state.isLoading) {
      _emit(const AsyncData<AuthSession?>(null));
    }
  }

  @override
  void dispose() {
    _routerChange.dispose();
    super.dispose();
  }
}

final authNotifierProvider =
    StateNotifierProvider<AuthNotifier, AsyncValue<AuthSession?>>((ref) {
  final api = ref.watch(authApiProvider);
  return AuthNotifier(
    tokenStore: ref.watch(tokenStoreProvider),
    loginFn: api.login,
    logoutFn: api.logout,
  );
});

/// Authenticated Dio: Bearer/tenant headers plus silent
/// refresh-on-401 with single-flight + retry-once.
final authedDioProvider = Provider<Dio>((ref) {
  final baseUrl = ref.watch(appConfigProvider).apiBaseUrl;
  final refreshDio = buildPlainDio(baseUrl);
  ref.onDispose(refreshDio.close);

  final interceptor = AuthInterceptor(
    tokenStore: ref.watch(tokenStoreProvider),
    refreshDio: refreshDio,
    onRefreshed: (session) =>
        ref.read(authNotifierProvider.notifier).handleRefreshed(session),
    onSignedOut: () =>
        ref.read(authNotifierProvider.notifier).handleSignedOut(),
  );
  final dio = Dio(
    BaseOptions(
      baseUrl: normalizeBaseUrl(baseUrl),
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 20),
      contentType: Headers.jsonContentType,
      responseType: ResponseType.json,
    ),
  )..interceptors.add(interceptor);
  interceptor.dio = dio;
  ref.onDispose(dio.close);
  return dio;
});

final erpRepositoryProvider = Provider<ErpRepository>(
  (ref) => DioErpRepository(ref.watch(authedDioProvider)),
);

final trialBalanceProvider = FutureProvider.autoDispose<TrialBalance>(
  (ref) => ref.watch(erpRepositoryProvider).trialBalance(),
);

final notificationsProvider = FutureProvider.autoDispose<List<AppNotification>>(
  (ref) => ref.watch(erpRepositoryProvider).notifications(limit: 50),
);

final invoicesProvider = FutureProvider.autoDispose<List<InvoiceSummary>>(
  (ref) => ref.watch(erpRepositoryProvider).invoices(limit: 50),
);

final invoiceDetailProvider =
    FutureProvider.autoDispose.family<InvoiceDetail, String>(
  (ref, id) => ref.watch(erpRepositoryProvider).invoiceDetail(id),
);

final openDocumentsProvider = FutureProvider.autoDispose<List<OpenDocument>>(
  (ref) => ref.watch(erpRepositoryProvider).openDocuments(direction: 'receipt'),
);

final journalsProvider = FutureProvider.autoDispose<List<JournalEntrySummary>>(
  (ref) => ref.watch(erpRepositoryProvider).journals(limit: 50),
);

final journalDetailProvider =
    FutureProvider.autoDispose.family<JournalDetail, String>(
  (ref, id) => ref.watch(erpRepositoryProvider).journalDetail(id),
);
