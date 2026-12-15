import 'package:erp_mobile/src/core/money.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('formatDecimalMoney (decimal strings, never via double)', () {
    test('pads to the currency exponent', () {
      expect(formatDecimalMoney('100', currency: 'USD'), '100.00 USD');
      expect(formatDecimalMoney('100.5', currency: 'USD'), '100.50 USD');
      expect(formatDecimalMoney('100.55'), '100.55');
    });

    test('groups thousands', () {
      expect(formatDecimalMoney('1234567.8'), '1,234,567.80');
      expect(formatDecimalMoney('1000000'), '1,000,000.00');
    });

    test('rounds half-up beyond the exponent using digits only', () {
      expect(formatDecimalMoney('1.005'), '1.01');
      expect(formatDecimalMoney('1.004'), '1.00');
      expect(formatDecimalMoney('999.995'), '1,000.00');
      expect(formatDecimalMoney('2.675'), '2.68');
    });

    test('handles sign and zero', () {
      expect(formatDecimalMoney('-5'), '-5.00');
      expect(formatDecimalMoney('-0.00'), '0.00');
      expect(formatDecimalMoney('0'), '0.00');
    });

    test('zero-exponent currencies', () {
      expect(formatDecimalMoney('500', currency: 'JPY'), '500 JPY');
      expect(formatDecimalMoney('500.5', currency: 'JPY'), '501 JPY');
    });

    test('three-exponent currencies', () {
      expect(formatDecimalMoney('1.2', currency: 'KWD'), '1.200 KWD');
    });

    test('malformed input passes through unchanged', () {
      expect(formatDecimalMoney('abc'), 'abc');
      expect(formatDecimalMoney(null), '');
    });
  });

  group('formatMinorMoney (integer minor strings)', () {
    test('uses exponent 2 by default', () {
      expect(formatMinorMoney('129950', currency: 'USD'), '1,299.50 USD');
      expect(formatMinorMoney('129950'), '1,299.50');
    });

    test('pads small amounts and handles negatives', () {
      expect(formatMinorMoney('5'), '0.05');
      expect(formatMinorMoney('0'), '0.00');
      expect(formatMinorMoney('-500'), '-5.00');
    });

    test('honours zero-exponent currencies', () {
      expect(formatMinorMoney('500', currency: 'JPY'), '500 JPY');
    });
  });

  group('string-exact comparisons and sums', () {
    test('moneyDecimalEquals normalizes representations', () {
      expect(moneyDecimalEquals('1250.00', '1250.0'), isTrue);
      expect(moneyDecimalEquals('1250.00', '1250.01'), isFalse);
      expect(moneyDecimalEquals('-0.00', '0'), isTrue);
    });

    test('decimalToMinorBigInt is exact for large values', () {
      expect(
        decimalToMinorBigInt('999999999999.99'),
        BigInt.parse('99999999999999'),
      );
      expect(decimalToMinorBigInt('nope'), isNull);
    });

    test('sumMinorStrings sums integer strings exactly', () {
      expect(
        sumMinorStrings(['100', '250', 'bad', null, '-50']),
        BigInt.from(300),
      );
    });
  });
}
