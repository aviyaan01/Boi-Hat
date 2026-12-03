class AuthValidators {
  static const Set<String> reservedUsernames = {
    'admin',
    'administrator',
    'support',
    'boihat',
    'boi_hat',
    'root',
    'api',
    'null',
    'undefined',
    'system',
    'moderator',
    'help',
    'test',
    'official',
    'auth',
    'user',
    'superuser',
    'owner',
  };

  static const Set<String> commonPasswords = {
    'password',
    'password1',
    'password12',
    'password123',
    'password1234',
    'passw0rd',
    '12345678',
    '123456789',
    '1234567890',
    '11111111',
    '00000000',
    '87654321',
    '987654321',
    'qwerty12',
    'qwerty123',
    'qwertyuiop',
    'abc12345',
    'abcd1234',
    'admin123',
    'admin1234',
    'letmein123',
    'welcome123',
    'iloveyou',
    'bangladesh',
    'bangladesh123',
    'dhaka123',
    'boihat123',
  };

  /// Full name validation: 2-60 chars, allows Bangla and English letters, spaces, dots, parentheses, hyphens.
  static String? validateName(String? value) {
    if (value == null || value.trim().isEmpty) {
      return 'আপনার পুরো নাম লিখুন (Full name is required)';
    }

    final trimmed = value.trim().replaceAll(RegExp(r'\s+'), ' ');
    if (trimmed.length < 2) {
      return 'নাম কমপক্ষে ২ অক্ষরের হতে হবে (At least 2 characters)';
    }
    if (trimmed.length > 60) {
      return 'নাম সর্বোচ্চ ৬০ অক্ষরের হতে পারবে (Maximum 60 characters)';
    }

    final nameRegex = RegExp(r"^[\p{L}\p{M}\s.()'-]+$", unicode: true);
    if (!nameRegex.hasMatch(trimmed)) {
      return 'নামে শুধুমাত্র বর্ণ, স্পেস ও ডট গ্রহণযোগ্য (Only letters, spaces, and dots allowed)';
    }

    return null;
  }

  /// Username validation: 3-20 chars, lowercase letters (a-z), digits (0-9), and underscore (_).
  static String? validateUsername(String? value) {
    if (value == null || value.trim().isEmpty) {
      return 'ইউজারনেম লিখুন (Username is required)';
    }

    final lower = value.trim().toLowerCase();
    if (lower.length < 3) {
      return 'ইউজারনেম কমপক্ষে ৩ অক্ষরের হতে হবে (At least 3 characters)';
    }
    if (lower.length > 20) {
      return 'ইউজারনেম সর্বোচ্চ ২০ অক্ষরের হতে পারবে (Maximum 20 characters)';
    }

    if (!RegExp(r'^[a-z0-9_]+$').hasMatch(lower)) {
      return 'শুধুমাত্র ইংরেজি ছোট হাতের অক্ষর (a-z), সংখ্যা (0-9) এবং আন্ডারস্কোর (_) ব্যবহার করুন';
    }

    if (RegExp(r'_{2,}').hasMatch(lower)) {
      return 'পরপর একাধিক আন্ডারস্কোর ব্যবহার করা যাবে না';
    }

    if (reservedUsernames.contains(lower)) {
      return 'এই ইউজারনেমটি সিস্টেমের জন্য সংরক্ষিত (Reserved username)';
    }

    return null;
  }

  /// Password validation: min 8 chars, max 128, rejects very common passwords.
  static String? validatePassword(String? value, {String? username}) {
    if (value == null || value.isEmpty) {
      return 'পাসওয়ার্ড লিখুন (Password is required)';
    }
    if (value.length < 8) {
      return 'পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে (At least 8 characters)';
    }
    if (value.length > 128) {
      return 'পাসওয়ার্ড সর্বোচ্চ ১২৮ অক্ষরের হতে পারবে';
    }
    final lower = value.trim().toLowerCase();
    if (commonPasswords.contains(lower)) {
      return 'এই পাসওয়ার্ডটি খুবই সাধারণ, আরও শক্তিশালী পাসওয়ার্ড দিন';
    }
    if (RegExp(r'^(.)\1+$').hasMatch(value)) {
      return 'একই অক্ষর বারবার ব্যবহার করে পাসওয়ার্ড দেওয়া যাবে না';
    }
    if (username != null && username.trim().isNotEmpty && lower == username.trim().toLowerCase()) {
      return 'পাসওয়ার্ড ইউজারনেমের মতো হওয়া যাবে না';
    }
    return null;
  }

  static String? validateConfirmPassword(String? password, String? confirmPassword) {
    if (confirmPassword == null || confirmPassword.isEmpty) {
      return 'পাসওয়ার্ড নিশ্চিত করুন (Please confirm password)';
    }
    if (password != confirmPassword) {
      return 'দুটি পাসওয়ার্ড মেলেনি (Passwords do not match)';
    }
    return null;
  }

  static String? validateRecoveryCode(String? value) {
    if (value == null || value.trim().isEmpty) {
      return 'রিকভারি কোড লিখুন (Recovery code is required)';
    }
    final clean = value.trim().replaceAll(RegExp(r'[^a-zA-Z0-9]'), '');
    if (clean.length < 6) {
      return 'সঠিক রিকভারি কোড লিখুন (Enter a valid recovery code)';
    }
    return null;
  }
}
