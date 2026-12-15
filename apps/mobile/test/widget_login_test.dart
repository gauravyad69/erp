import 'package:dio/dio.dart';
import 'package:erp_mobile/src/core/token_store.dart';
import 'package:erp_mobile/src/providers.dart';
import 'package:erp_mobile/src/repositories/erp_repository.dart';
import 'package:erp_mobile/src/screens/login_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fakes.dart';

/// Login flow end-to-end (screen -> AuthNotifier -> AuthApi) against a
/// mocked Dio adapter: no network, tokens land in the store.
void main() {
  late InMemoryTokenStore store;
  late AuthNotifier notifier;

  Dio fakePlainDio() {
    final adapter = FakeHttpAdapter((options) {
      final data = options.data is Map
          ? (options.data as Map).cast<String, dynamic>()
          : <String, dynamic>{};
      final email = data['email'] as String? ?? '';
      final password = data['password'] as String? ?? '';
      if (email == 'limited@acme.test') {
        return jsonResponse({'message': 'Too many login attempts'}, 429);
      }
      if (password == 'secret123') {
        return jsonResponse(
          sessionJson(
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            email: email,
          ),
          200,
        );
      }
      if (options.path.contains('/auth/logout')) {
        return jsonResponse({'success': true}, 201);
      }
      return jsonResponse({'message': 'Invalid email or password'}, 401);
    });
    return Dio(BaseOptions(baseUrl: 'http://test/api/v1'))
      ..httpClientAdapter = adapter;
  }

  setUp(() {
    store = InMemoryTokenStore();
    final api = AuthApi(fakePlainDio());
    notifier = AuthNotifier(
      tokenStore: store,
      loginFn: api.login,
      logoutFn: api.logout,
    );
  });

  Future<void> pumpLogin(WidgetTester tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          authNotifierProvider.overrideWith((ref) => notifier),
        ],
        child: const MaterialApp(home: LoginScreen()),
      ),
    );
    await tester.pumpAndSettle();
  }

  testWidgets('successful login stores the session', (tester) async {
    await pumpLogin(tester);

    await tester.enterText(
      find.byKey(const ValueKey('email-field')),
      'admin@acme.test',
    );
    await tester.enterText(
      find.byKey(const ValueKey('password-field')),
      'secret123',
    );
    await tester.tap(find.byKey(const ValueKey('login-button')));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('error-banner')), findsNothing);
    expect(notifier.session?.accessToken, 'access-1');
    expect((await store.readSession())?.refreshToken, 'refresh-1');
  });

  testWidgets('invalid credentials show the API error', (tester) async {
    await pumpLogin(tester);

    await tester.enterText(
      find.byKey(const ValueKey('email-field')),
      'admin@acme.test',
    );
    await tester.enterText(
      find.byKey(const ValueKey('password-field')),
      'wrong-password',
    );
    await tester.tap(find.byKey(const ValueKey('login-button')));
    await tester.pumpAndSettle();

    expect(find.textContaining('Invalid email or password'), findsOneWidget);
    expect(notifier.session, isNull);
    expect(await store.readSession(), isNull);
  });

  testWidgets('HTTP 429 is surfaced with guidance', (tester) async {
    await pumpLogin(tester);

    await tester.enterText(
      find.byKey(const ValueKey('email-field')),
      'limited@acme.test',
    );
    await tester.enterText(
      find.byKey(const ValueKey('password-field')),
      'secret123',
    );
    await tester.tap(find.byKey(const ValueKey('login-button')));
    await tester.pumpAndSettle();

    expect(find.textContaining('429'), findsWidgets);
    expect(find.textContaining('wait a moment'), findsOneWidget);
  });

  testWidgets('empty fields are validated client-side', (tester) async {
    await pumpLogin(tester);

    await tester.tap(find.byKey(const ValueKey('login-button')));
    await tester.pumpAndSettle();

    expect(find.text('Enter your email'), findsOneWidget);
    expect(find.text('Enter your password'), findsOneWidget);
  });
}
