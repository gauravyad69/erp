import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../models/models.dart';

/// Persists the current [AuthSession] (access token, refresh token,
/// tenant and user profile) between app launches.
abstract class TokenStore {
  Future<AuthSession?> readSession();
  Future<void> saveSession(AuthSession session);
  Future<void> clear();
}

/// In-memory store. Used in tests and as a safe fallback when the
/// platform secure storage is unavailable.
class InMemoryTokenStore implements TokenStore {
  AuthSession? _session;

  InMemoryTokenStore([this._session]);

  @override
  Future<AuthSession?> readSession() async => _session;

  @override
  Future<void> saveSession(AuthSession session) async {
    _session = session;
  }

  @override
  Future<void> clear() async {
    _session = null;
  }
}

/// Stores tokens with `flutter_secure_storage` (Keychain/Keystore on
/// mobile, libsecret on Linux, localStorage on web).
class SecureTokenStore implements TokenStore {
  static const _kSession = 'erp.auth_session.v1';

  final FlutterSecureStorage _storage;

  SecureTokenStore([FlutterSecureStorage? storage])
      : _storage = storage ?? const FlutterSecureStorage();

  @override
  Future<AuthSession?> readSession() async {
    try {
      final raw = await _storage.read(key: _kSession);
      if (raw == null || raw.isEmpty) return null;
      final decoded = jsonDecode(raw);
      if (decoded is! Map) return null;
      return AuthSession.fromJson(decoded.cast<String, dynamic>());
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> saveSession(AuthSession session) async {
    try {
      await _storage.write(key: _kSession, value: jsonEncode(session.toJson()));
    } catch (_) {
      // Secure storage unavailable (e.g. headless test environment):
      // the session still lives in memory via the auth notifier.
    }
  }

  @override
  Future<void> clear() async {
    try {
      await _storage.delete(key: _kSession);
    } catch (_) {
      // See saveSession.
    }
  }
}
