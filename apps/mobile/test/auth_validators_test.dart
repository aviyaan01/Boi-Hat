import 'package:flutter_test/flutter_test.dart';
import 'package:boi_hat_mobile/core/auth_validators.dart';

void main() {
  group('AuthValidators - Name Validation', () {
    test('validates valid Bangla and English names', () {
      expect(AuthValidators.validateName('Md. Rahim Uddin'), isNull);
      expect(AuthValidators.validateName('তানভীর আহমেদ'), isNull);
      expect(AuthValidators.validateName('A.K.M. Fazlul Huq'), isNull);
      expect(AuthValidators.validateName('Dr. Farhana (Seller)'), isNull);
    });

    test('rejects empty or short names (<2 chars)', () {
      expect(AuthValidators.validateName(''), isNotNull);
      expect(AuthValidators.validateName('  '), isNotNull);
      expect(AuthValidators.validateName('A'), isNotNull);
    });

    test('rejects names with invalid symbols', () {
      expect(AuthValidators.validateName(r'Rahim @#$%'), isNotNull);
      expect(AuthValidators.validateName('User<script>'), isNotNull);
    });

    test('rejects names exceeding 60 characters', () {
      final longName = 'A' * 61;
      expect(AuthValidators.validateName(longName), isNotNull);
    });
  });

  group('AuthValidators - Username Validation', () {
    test('accepts valid 3-20 char lowercase letters, digits, and underscore', () {
      expect(AuthValidators.validateUsername('rahim_uddin'), isNull);
      expect(AuthValidators.validateUsername('book_reader_99'), isNull);
      expect(AuthValidators.validateUsername('anika123'), isNull);
      expect(AuthValidators.validateUsername('99readers'), isNull);
    });

    test('rejects dots, spaces, and invalid symbols', () {
      expect(AuthValidators.validateUsername('book.reader'), isNotNull);
      expect(AuthValidators.validateUsername('book reader'), isNotNull);
      expect(AuthValidators.validateUsername('user@name'), isNotNull);
    });

    test('rejects consecutive underscores', () {
      expect(AuthValidators.validateUsername('user__name'), isNotNull);
    });

    test('rejects reserved system usernames', () {
      expect(AuthValidators.validateUsername('admin'), isNotNull);
      expect(AuthValidators.validateUsername('boihat'), isNotNull);
      expect(AuthValidators.validateUsername('support'), isNotNull);
      expect(AuthValidators.validateUsername('root'), isNotNull);
    });

    test('rejects length <3 or >20', () {
      expect(AuthValidators.validateUsername('ab'), isNotNull);
      expect(AuthValidators.validateUsername('a_very_long_username_exceeding_twenty'), isNotNull);
    });
  });

  group('AuthValidators - Password & Recovery Code Validation', () {
    test('accepts strong passwords of length >= 8', () {
      expect(AuthValidators.validatePassword('StrongPass!2026'), isNull);
      expect(AuthValidators.validatePassword('myBookShelf99'), isNull);
    });

    test('rejects short or common passwords', () {
      expect(AuthValidators.validatePassword('short'), isNotNull);
      expect(AuthValidators.validatePassword('password123'), isNotNull);
      expect(AuthValidators.validatePassword('12345678'), isNotNull);
      expect(AuthValidators.validatePassword('aaaaaaaa'), isNotNull);
    });

    test('validates confirm password match', () {
      expect(AuthValidators.validateConfirmPassword('StrongPass!2026', 'StrongPass!2026'), isNull);
      expect(AuthValidators.validateConfirmPassword('StrongPass!2026', 'Different!2026'), isNotNull);
    });

    test('validates recovery code format', () {
      expect(AuthValidators.validateRecoveryCode('ABCD-2345'), isNull);
      expect(AuthValidators.validateRecoveryCode(''), isNotNull);
      expect(AuthValidators.validateRecoveryCode('123'), isNotNull);
    });
  });
}
