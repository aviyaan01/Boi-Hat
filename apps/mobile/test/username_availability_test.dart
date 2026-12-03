import 'package:flutter_test/flutter_test.dart';
import 'package:boi_hat_mobile/core/auth_localizations.dart';
import 'package:boi_hat_mobile/core/auth_validators.dart';

void main() {
  group('Username Availability - Localization & Error Mapping', () {
    test('provides correct Bengali message for inconclusive check', () {
      expect(
        AuthLocalizations.usernameInconclusive,
        'যাচাই করা যায়নি, আবার চেষ্টা করুন',
      );
    });

    test('provides retry action label', () {
      expect(AuthLocalizations.retryCheck, 'আবার চেষ্টা করুন');
    });

    test('maps specific auth errors instead of generic no internet error', () {
      expect(
        AuthLocalizations.mapError(Exception('Invalid username or password')),
        contains('ইউজারনেম'),
      );
      expect(
        AuthLocalizations.mapError(Exception('This password is too common')),
        contains('পাসওয়ার্ড'),
      );
      expect(
        AuthLocalizations.mapError(Exception('TimeoutException: timed out')),
        contains('সার্ভার চালু হচ্ছে'),
      );
      expect(
        AuthLocalizations.mapError(Exception('Too many login attempts')),
        contains('অতিরিক্ত'),
      );
    });
  });

  group('Username Availability - Signup Button Logic Invariants', () {
    bool computeIsSignupButtonEnabled({
      required String name,
      required String username,
      required String password,
      required String confirmPassword,
      required bool? usernameAvailable,
      required bool usernameInconclusive,
    }) {
      return AuthValidators.validateName(name) == null &&
          AuthValidators.validateUsername(username) == null &&
          (usernameAvailable == true || usernameInconclusive == true) &&
          AuthValidators.validatePassword(password, username: username) == null &&
          AuthValidators.validateConfirmPassword(password, confirmPassword) == null;
    }

    const validName = 'তানভীর আহমেদ';
    const validUsername = 'tanvir_books';
    const validPassword = 'StrongPassword!99';

    test('enables signup when username check is explicitly available', () {
      final enabled = computeIsSignupButtonEnabled(
        name: validName,
        username: validUsername,
        password: validPassword,
        confirmPassword: validPassword,
        usernameAvailable: true,
        usernameInconclusive: false,
      );
      expect(enabled, isTrue);
    });

    test('disables signup when username check is explicitly taken (available == false)', () {
      final enabled = computeIsSignupButtonEnabled(
        name: validName,
        username: validUsername,
        password: validPassword,
        confirmPassword: validPassword,
        usernameAvailable: false,
        usernameInconclusive: false,
      );
      expect(enabled, isFalse);
    });

    test('enables signup when username check is inconclusive (network/timeout failure)', () {
      final enabled = computeIsSignupButtonEnabled(
        name: validName,
        username: validUsername,
        password: validPassword,
        confirmPassword: validPassword,
        usernameAvailable: null,
        usernameInconclusive: true,
      );
      expect(enabled, isTrue);
    });

    test('disables signup if username check has not completed and is not inconclusive', () {
      final enabled = computeIsSignupButtonEnabled(
        name: validName,
        username: validUsername,
        password: validPassword,
        confirmPassword: validPassword,
        usernameAvailable: null,
        usernameInconclusive: false,
      );
      expect(enabled, isFalse);
    });

    test('disables signup if username has syntax error even if inconclusive flag was set', () {
      final enabled = computeIsSignupButtonEnabled(
        name: validName,
        username: 'invalid.user!',
        password: validPassword,
        confirmPassword: validPassword,
        usernameAvailable: null,
        usernameInconclusive: true,
      );
      expect(enabled, isFalse);
    });

    test('disables signup if password is weak or mismatched', () {
      final weakPass = computeIsSignupButtonEnabled(
        name: validName,
        username: validUsername,
        password: 'password123',
        confirmPassword: 'password123',
        usernameAvailable: true,
        usernameInconclusive: false,
      );
      expect(weakPass, isFalse);

      final mismatch = computeIsSignupButtonEnabled(
        name: validName,
        username: validUsername,
        password: validPassword,
        confirmPassword: 'OtherPassword!99',
        usernameAvailable: true,
        usernameInconclusive: false,
      );
      expect(mismatch, isFalse);
    });
  });
}
