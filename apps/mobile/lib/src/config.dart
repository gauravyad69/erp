/// Runtime configuration for the ERP API.
///
/// Override at build/run time with:
///   flutter run --dart-define=API_BASE_URL=http://192.168.1.10:3000/api/v1
const String kDefaultApiBaseUrl = 'http://10.0.2.2:3000/api/v1';

String normalizeBaseUrl(String url) {
  var out = url.trim();
  while (out.endsWith('/')) {
    out = out.substring(0, out.length - 1);
  }
  return out;
}

class AppConfig {
  final String apiBaseUrl;

  const AppConfig(this.apiBaseUrl);

  factory AppConfig.fromEnv() {
    const raw = String.fromEnvironment(
      'API_BASE_URL',
      defaultValue: kDefaultApiBaseUrl,
    );
    return AppConfig(normalizeBaseUrl(raw));
  }
}
