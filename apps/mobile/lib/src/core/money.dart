/// Money formatting helpers.
///
/// The API represents money as decimal strings (e.g. `"1299.50"`) or as
/// integer minor-unit strings (e.g. `"129950"` minor = 1299.50 major).
/// Neither form is ever parsed through `double`: all arithmetic here is
/// done on the decimal digit strings / [BigInt] so values stay exact.
/// Rounding (only needed when a decimal string has more fractional digits
/// than the currency exponent) is half-up, performed on digits.
library;

const Map<String, int> _zeroExponentCurrencies = {
  'JPY': 0,
  'KRW': 0,
  'VND': 0,
  'CLP': 0,
};

const Map<String, int> _threeExponentCurrencies = {
  'BHD': 3,
  'KWD': 3,
  'OMR': 3,
  'JOD': 3,
  'TND': 3,
};

/// ISO 4217 minor-unit exponent for [currency] (default 2).
int exponentForCurrency(String? currency) {
  if (currency == null || currency.isEmpty) return 2;
  final code = currency.toUpperCase();
  if (_zeroExponentCurrencies.containsKey(code)) return 0;
  if (_threeExponentCurrencies.containsKey(code)) return 3;
  return 2;
}

final RegExp _decimalRe = RegExp(r'^-?\d+(\.\d+)?$');
final RegExp _integerRe = RegExp(r'^-?\d+$');

bool isDecimalMoneyString(String? value) =>
    value != null && _decimalRe.hasMatch(value.trim());

bool isIntegerString(String? value) =>
    value != null && _integerRe.hasMatch(value.trim());

/// Inserts thousands separators into a non-negative integer digit string.
String groupThousands(String intPart) {
  if (intPart.length <= 3) return intPart;
  final buf = StringBuffer();
  final first = intPart.length % 3;
  var i = 0;
  if (first != 0) {
    buf.write(intPart.substring(0, first));
    i = first;
  }
  while (i < intPart.length) {
    if (buf.isNotEmpty) buf.write(',');
    buf.write(intPart.substring(i, i + 3));
    i += 3;
  }
  return buf.toString();
}

/// Rounds a validated unsigned decimal digit pair half-up to [exponent]
/// fractional digits and returns the combined minor-unit digit string
/// (integer and fractional digits concatenated, no sign).
String _roundToMinorDigits(String intPart, String fracPart, int exponent) {
  var keepFrac = fracPart;
  var combined = intPart;
  if (keepFrac.length > exponent) {
    final roundDigit = keepFrac.codeUnitAt(exponent) - 0x30; // '0'
    keepFrac = keepFrac.substring(0, exponent);
    combined = '$intPart$keepFrac';
    if (roundDigit >= 5) {
      combined = (BigInt.parse(combined.isEmpty ? '0' : combined) + BigInt.one)
          .toString();
    }
  } else {
    combined = '$intPart${keepFrac.padRight(exponent, '0')}';
  }
  // Strip leading zeros but keep at least one digit.
  combined = combined.replaceFirst(RegExp(r'^0+(?=\d)'), '');
  return combined;
}

String _formatFromMinorDigits(
  String minorDigits,
  bool negative,
  int exponent,
  String? currency,
) {
  final isZero = minorDigits == '0';
  var digits = minorDigits;
  String intPart;
  String fracPart = '';
  if (exponent == 0) {
    intPart = digits;
  } else {
    digits = digits.padLeft(exponent + 1, '0');
    intPart = digits.substring(0, digits.length - exponent);
    fracPart = digits.substring(digits.length - exponent);
  }
  final sign = (negative && !isZero) ? '-' : '';
  final grouped = groupThousands(intPart);
  final body = exponent == 0 ? '$sign$grouped' : '$sign$grouped.$fracPart';
  if (currency != null && currency.isNotEmpty) {
    return '$body ${currency.toUpperCase()}';
  }
  return body;
}

/// Converts a decimal money string (e.g. `"1299.5"`) to minor units as a
/// [BigInt], rounding half-up at [exponent] fractional digits.
/// Returns `null` for malformed input.
BigInt? decimalToMinorBigInt(String? value, {int exponent = 2}) {
  if (value == null || !_decimalRe.hasMatch(value.trim())) return null;
  final trimmed = value.trim();
  final negative = trimmed.startsWith('-');
  final body = negative ? trimmed.substring(1) : trimmed;
  final parts = body.split('.');
  final intPart = parts[0];
  final fracPart = parts.length > 1 ? parts[1] : '';
  final minorDigits = _roundToMinorDigits(intPart, fracPart, exponent);
  final magnitude = BigInt.parse(minorDigits.isEmpty ? '0' : minorDigits);
  return negative ? -magnitude : magnitude;
}

/// Formats a decimal money string from the API for display, e.g.
/// `formatDecimalMoney("1299.5", currency: "USD")` -> `"1,299.50 USD"`.
/// Malformed input is returned unchanged (trimmed).
String formatDecimalMoney(String? value, {String? currency}) {
  if (value == null) return '';
  final trimmed = value.trim();
  if (!_decimalRe.hasMatch(trimmed)) return trimmed;
  final exponent = exponentForCurrency(currency);
  final negative = trimmed.startsWith('-');
  final body = negative ? trimmed.substring(1) : trimmed;
  final parts = body.split('.');
  final minorDigits =
      _roundToMinorDigits(parts[0], parts.length > 1 ? parts[1] : '', exponent);
  return _formatFromMinorDigits(minorDigits, negative, exponent, currency);
}

/// Formats an integer minor-unit string from the API for display, e.g.
/// `formatMinorMoney("129950", currency: "USD")` -> `"1,299.50 USD"`.
/// The exponent defaults to 2 (or the currency's exponent when given).
String formatMinorMoney(
  String? minor, {
  String? currency,
  int? exponent,
}) {
  if (minor == null) return '';
  final trimmed = minor.trim();
  if (!_integerRe.hasMatch(trimmed)) return trimmed;
  final exp = exponent ?? exponentForCurrency(currency);
  final value = BigInt.parse(trimmed);
  final negative = value.isNegative;
  final digits = value.abs().toString();
  return _formatFromMinorDigits(digits, negative, exp, currency);
}

/// Compares two decimal money strings for equality at the currency
/// exponent, without going through floating point. Falls back to a
/// trimmed string comparison for malformed input.
bool moneyDecimalEquals(String? a, String? b, {String? currency}) {
  final exp = exponentForCurrency(currency);
  final av = decimalToMinorBigInt(a, exponent: exp);
  final bv = decimalToMinorBigInt(b, exponent: exp);
  if (av != null && bv != null) return av == bv;
  return (a ?? '').trim() == (b ?? '').trim();
}

/// Sums integer minor-unit strings exactly. Malformed entries count as 0.
BigInt sumMinorStrings(Iterable<String?> values) {
  var total = BigInt.zero;
  for (final v in values) {
    if (v == null) continue;
    final parsed = BigInt.tryParse(v.trim());
    if (parsed != null) total += parsed;
  }
  return total;
}
