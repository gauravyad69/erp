import 'dart:async';

import 'package:dio/dio.dart';
import 'package:erp_mobile/src/core/auth_interceptor.dart';
import 'package:erp_mobile/src/core/token_store.dart';
import 'package:erp_mobile/src/models/models.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fakes.dart';

/// Builds an authed Dio + interceptor stack against a [FakeHttpAdapter]
/// that serves both data and refresh endpoints.
class _Harness {
  late final Dio dio;
  late final InMemoryTokenStore store;
  late final FakeHttpAdapter adapter;
  AuthSession? refreshedSession;
  var signedOutCalls = 0;

  _Harness({
    required FutureOr<ResponseBody> Function(RequestOptions) handler,
    AuthSession? seed,
  }) {
    store = InMemoryTokenStore(seed ?? makeSession());
    adapter = FakeHttpAdapter(handler);
    final refreshDio = Dio(BaseOptions(baseUrl: 'http://test/api/v1'))
      ..httpClientAdapter = adapter;
    final interceptor = AuthInterceptor(
      tokenStore: store,
      refreshDio: refreshDio,
      onRefreshed: (s) async {
        refreshedSession = s;
      },
      onSignedOut: () async {
        signedOutCalls++;
      },
    );
    dio = Dio(BaseOptions(baseUrl: 'http://test/api/v1'))
      ..httpClientAdapter = adapter
      ..interceptors.add(interceptor);
    interceptor.dio = dio;
  }
}

void main() {
  group('AuthInterceptor: silent refresh on 401', () {
    test('refreshes once and retries the original request', () async {
      var refreshCount = 0;
      final invoicesAuth = <Object?>[];
      final h = _Harness(
        handler: (options) {
          if (options.path.contains('/auth/refresh')) {
            refreshCount++;
            expect(
              (options.data as Map)['refreshToken'],
              'old-refresh',
            );
            return jsonResponse(
              sessionJson(
                  accessToken: 'new-access', refreshToken: 'new-refresh'),
              200,
            );
          }
          invoicesAuth.add(options.headers['Authorization']);
          if (options.headers['Authorization'] == 'Bearer new-access') {
            return jsonResponse([
              {'id': 'inv-1'},
            ], 200);
          }
          return jsonResponse({'message': 'Unauthorized'}, 401);
        },
      );

      final resp = await h.dio.get<dynamic>('/sales/invoices');

      expect(resp.statusCode, 200);
      expect(resp.data, [
        {'id': 'inv-1'},
      ]);
      expect(refreshCount, 1);
      expect(invoicesAuth, ['Bearer old-access', 'Bearer new-access']);
      expect(h.refreshedSession?.accessToken, 'new-access');
      expect((await h.store.readSession())?.refreshToken, 'new-refresh');
      expect(h.signedOutCalls, 0);
    });

    test('concurrent 401s share a single-flight refresh', () async {
      var refreshCount = 0;
      final h = _Harness(
        handler: (options) async {
          if (options.path.contains('/auth/refresh')) {
            refreshCount++;
            // Keep the refresh in flight while the second request 401s.
            await Future<void>.delayed(const Duration(milliseconds: 30));
            return jsonResponse(
              sessionJson(
                  accessToken: 'new-access', refreshToken: 'new-refresh'),
              200,
            );
          }
          if (options.headers['Authorization'] == 'Bearer new-access') {
            return jsonResponse({'ok': true}, 200);
          }
          return jsonResponse({'message': 'Unauthorized'}, 401);
        },
      );

      final results = await Future.wait([
        h.dio.get<dynamic>('/sales/invoices'),
        h.dio.get<dynamic>('/payments/open-documents'),
      ]);

      expect(results.map((r) => r.statusCode), [200, 200]);
      expect(refreshCount, 1);
      expect(h.signedOutCalls, 0);
    });

    test('failed refresh signs out and propagates the 401', () async {
      final h = _Harness(
        handler: (options) {
          if (options.path.contains('/auth/refresh')) {
            return jsonResponse({'message': 'Invalid refresh token'}, 401);
          }
          return jsonResponse({'message': 'Unauthorized'}, 401);
        },
      );

      await expectLater(
        h.dio.get<dynamic>('/sales/invoices'),
        throwsA(
          isA<DioException>().having(
            (e) => e.response?.statusCode,
            'statusCode',
            401,
          ),
        ),
      );
      expect(h.signedOutCalls, 1);
    });

    test('non-401 errors pass through without refreshing', () async {
      var refreshCount = 0;
      final h = _Harness(
        handler: (options) {
          if (options.path.contains('/auth/refresh')) refreshCount++;
          return jsonResponse({'message': 'Server error'}, 500);
        },
      );

      await expectLater(
        h.dio.get<dynamic>('/sales/invoices'),
        throwsA(isA<DioException>()),
      );
      expect(refreshCount, 0);
      expect(h.signedOutCalls, 0);
    });

    test('attaches Authorization and X-Tenant-Id headers', () async {
      Object? seenAuth;
      Object? seenTenant;
      final h = _Harness(
        handler: (options) {
          seenAuth = options.headers['Authorization'];
          seenTenant = options.headers['X-Tenant-Id'];
          return jsonResponse({'ok': true}, 200);
        },
      );

      await h.dio.get<dynamic>('/notifications');

      expect(seenAuth, 'Bearer old-access');
      expect(seenTenant, 'tenant-1');
    });
  });
}
