import 'package:dio/dio.dart';

/// A user-presentable API error derived from a failed HTTP call.
class ApiException implements Exception {
  final String message;
  final int? statusCode;

  const ApiException(this.message, {this.statusCode});

  bool get isTooManyRequests => statusCode == 429;
  bool get isUnauthorized => statusCode == 401;

  @override
  String toString() => message;
}

String _extractMessage(Object? data) {
  if (data is Map) {
    final message = data['message'];
    if (message is String && message.trim().isNotEmpty) return message;
    if (message is List && message.isNotEmpty) {
      return message.map((e) => e.toString()).join(', ');
    }
    for (final key in const ['error', 'title', 'detail']) {
      final v = data[key];
      if (v is String && v.trim().isNotEmpty) return v;
    }
  }
  if (data is String && data.trim().isNotEmpty) return data;
  return '';
}

/// Converts a [DioException] into an [ApiException] with a readable
/// message, taking care to surface HTTP 429 (rate limited) clearly.
ApiException apiExceptionFromDio(DioException e) {
  final status = e.response?.statusCode;
  var message = _extractMessage(e.response?.data);
  if (status == 429) {
    final base = message.isEmpty ? 'Too many requests' : message;
    message = '$base (HTTP 429). Please wait a moment and try again.';
  } else if (message.isEmpty) {
    message = switch (e.type) {
      DioExceptionType.connectionTimeout ||
      DioExceptionType.sendTimeout ||
      DioExceptionType.receiveTimeout =>
        'Connection timed out. Check that the server is reachable and try again.',
      DioExceptionType.connectionError =>
        'Could not reach the server. Check the API base URL and your connection.',
      _ => status != null
          ? 'Request failed (HTTP $status).'
          : 'Network request failed. Please try again.',
    };
  }
  return ApiException(message, statusCode: status);
}
