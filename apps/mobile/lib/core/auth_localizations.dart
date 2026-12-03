enum AppLanguage { bn, en }

class AuthLocalizations {
  static AppLanguage currentLanguage = AppLanguage.bn;

  static bool get isBangla => currentLanguage == AppLanguage.bn;

  // --- UI Strings ---
  static String get welcomeTitle =>
      isBangla ? 'বই-হাট এ স্বাগতম' : 'Welcome to Boi-Hat';

  static String get welcomeSubtitle => isBangla
      ? 'ইউজারনেম ও পাসওয়ার্ড দিয়ে নিরাপদে প্রবেশ করুন'
      : 'Sign in securely with your username and password';

  static String get tabSignUp => isBangla ? 'নতুন অ্যাকাউন্ট' : 'Sign Up';
  static String get tabLogin => isBangla ? 'লগইন' : 'Log In';

  // Form Inputs
  static String get fullNameLabel => isBangla ? 'পুরো নাম' : 'Full Name';
  static String get fullNameHint => isBangla ? 'উদা: তানভীর আহমেদ' : 'e.g. Tanvir Ahmed';

  static String get usernameLabel => isBangla ? 'ইউজারনেম' : 'Username';
  static String get usernameHint => isBangla ? 'উদা: tanvir_books' : 'e.g. tanvir_books';

  static String get usernameAvailable =>
      isBangla ? 'এই ইউজারনেম পাওয়া যাবে' : 'Username is available';
  static String get usernameChecking =>
      isBangla ? 'যাচাই করা হচ্ছে...' : 'Checking availability...';
  static String get usernameTaken =>
      isBangla ? 'ইউজারনেমটি আগে থেকেই নেওয়া' : 'Username already taken';
  static String get usernameInconclusive =>
      isBangla ? 'যাচাই করা যায়নি, আবার চেষ্টা করুন' : 'Could not verify, please try again';
  static String get retryCheck => isBangla ? 'আবার চেষ্টা করুন' : 'Retry';

  static String get passwordLabel => isBangla ? 'পাসওয়ার্ড' : 'Password';
  static String get passwordHint =>
      isBangla ? 'কমপক্ষে ৮ অক্ষরের পাসওয়ার্ড' : 'At least 8 characters';
  static String get confirmPasswordLabel =>
      isBangla ? 'পাসওয়ার্ড নিশ্চিত করুন' : 'Confirm Password';
  static String get confirmPasswordHint =>
      isBangla ? 'আবার পাসওয়ার্ড লিখুন' : 'Re-enter your password';
  static String get newPasswordLabel => isBangla ? 'নতুন পাসওয়ার্ড' : 'New Password';

  static String get createAccountBtn => isBangla ? 'অ্যাকাউন্ট তৈরি করুন' : 'Create Account';
  static String get loginBtn => isBangla ? 'লগইন করুন' : 'Log In';

  // Recovery Codes Screen (shown once after signup)
  static String get recoveryTitle =>
      isBangla ? 'রিকভারি কোড সংরক্ষণ করুন' : 'Save Your Recovery Codes';
  static String get recoverySubtitle => isBangla
      ? 'পাসওয়ার্ড ভুলে গেলে অ্যাকাউন্ট ফিরে পেতে এই ৮টি একবার ব্যবহারযোগ্য কোড লাগবে। এগুলো আর কখনো দেখানো হবে না।'
      : 'Use these 8 one-time codes to recover your account if you forget your password. They will not be shown again.';
  static String get copyCodesBtn => isBangla ? 'কোড কপি করুন' : 'Copy Codes';
  static String get codesCopiedNotice =>
      isBangla ? 'রিকভারি কোড কপি করা হয়েছে!' : 'Recovery codes copied!';
  static String get savedCodesCheckbox =>
      isBangla ? 'আমি এই কোডগুলো নিরাপদে সংরক্ষণ করেছি' : 'I saved these codes';
  static String get continueBtn => isBangla ? 'চালিয়ে যান' : 'Continue';

  // Forgot Password / Account Recovery
  static String get forgotPasswordBtn =>
      isBangla ? 'পাসওয়ার্ড ভুলে গেছেন?' : 'Forgot password?';
  static String get recoverTitle =>
      isBangla ? 'পাসওয়ার্ড রিসেট করুন' : 'Reset Password';
  static String get recoverSubtitle => isBangla
      ? 'আপনার ইউজারনেম, একটি রিকভারি কোড এবং নতুন পাসওয়ার্ড দিন।'
      : 'Enter your username, one of your recovery codes, and a new password.';
  static String get recoveryCodeLabel => isBangla ? 'রিকভারি কোড' : 'Recovery Code';
  static String get recoveryCodeHint => isBangla ? 'উদা: ABCD-2345' : 'e.g. ABCD-2345';
  static String get resetPasswordBtn =>
      isBangla ? 'পাসওয়ার্ড পরিবর্তন করুন' : 'Reset Password';
  static String get backToLogin => isBangla ? 'লগইনে ফিরে যান' : 'Back to Log In';
  static String get passwordResetSuccess => isBangla
      ? 'পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে! নতুন পাসওয়ার্ড দিয়ে লগইন করুন।'
      : 'Password reset successful! Please log in with your new password.';

  static String get alreadyHaveAccount =>
      isBangla ? 'ইতিমধ্যে অ্যাকাউন্ট আছে? লগইন করুন' : 'Already have an account? Log In';
  static String get needAccount =>
      isBangla ? 'নতুন ব্যবহারকারী? অ্যাকাউন্ট তৈরি করুন' : 'New to Boi-Hat? Create Account';
  static String get serverConfig =>
      isBangla ? 'সার্ভার কনফিগারেশন' : 'Server Configuration';

  // --- Specific Friendly Error Handling ---
  static String mapError(dynamic error) {
    final msg = error.toString().replaceAll('Exception: ', '').trim();
    final lower = msg.toLowerCase();

    // 1. Server waking up / timeout / gateway cold-start
    if (lower.contains('timeoutexception') ||
        lower.contains('timed out') ||
        lower.contains('http 502') ||
        lower.contains('http 503') ||
        lower.contains('http 504') ||
        lower.contains('bad gateway')) {
      return isBangla
          ? 'সার্ভার চালু হচ্ছে, অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।'
          : 'Server is waking up. Please wait a few seconds and try again.';
    }

    // 2. Network unreachable
    if (lower.contains('socketexception') ||
        lower.contains('failed host lookup') ||
        msg.contains('সার্ভারে সংযোগ করা সম্ভব হয়নি')) {
      return isBangla
          ? 'সার্ভারে সংযোগ করা যায়নি। ইন্টারনেট সংযোগ পরীক্ষা করুন।'
          : 'Could not reach the server. Please check your internet connection.';
    }

    // 3. Username taken
    if (msg.contains('ইউজারনেমটি আগে থেকেই নেওয়া') ||
        msg.contains('ইতিমধ্যে ব্যবহৃত') ||
        lower.contains('username already taken')) {
      return isBangla
          ? 'এই ইউজারনেমটি আগে থেকেই নেওয়া হয়েছে। অন্য একটি বেছে নিন।'
          : 'This username is already taken. Please choose another.';
    }

    // 4. Weak / common password
    if (msg.contains('খুবই সাধারণ') ||
        msg.contains('কমপক্ষে ৮ অক্ষরের') ||
        lower.contains('too common') ||
        lower.contains('at least 8')) {
      return isBangla
          ? 'পাসওয়ার্ডটি দুর্বল বা খুবই সাধারণ। কমপক্ষে ৮ অক্ষরের শক্তিশালী পাসওয়ার্ড দিন।'
          : 'Password is too weak or common. Please use a stronger password (min 8 chars).';
    }

    // 5. Wrong credentials
    if (lower.contains('invalid username or password') ||
        msg.contains('ভুল ইউজারনেম অথবা পাসওয়ার্ড')) {
      return isBangla
          ? 'ভুল ইউজারনেম অথবা পাসওয়ার্ড। আবার চেষ্টা করুন।'
          : 'Invalid username or password. Please try again.';
    }

    // 6. Invalid recovery code
    if (lower.contains('recovery code') || msg.contains('রিকভারি কোড')) {
      return isBangla
          ? 'ভুল বা ব্যবহৃত রিকভারি কোড। সঠিক কোড দিয়ে আবার চেষ্টা করুন।'
          : 'Invalid or already used recovery code.';
    }

    // 7. Too many attempts / account locked
    if (lower.contains('too many') ||
        lower.contains('locked') ||
        msg.contains('অতিরিক্ত') ||
        msg.contains('লক')) {
      return isBangla
          ? 'অতিরিক্ত চেষ্টা করা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।'
          : 'Too many attempts. Please wait a while before trying again.';
    }

    return msg.isNotEmpty
        ? msg
        : (isBangla
            ? 'একটি সমস্যা হয়েছে। দয়া করে আবার চেষ্টা করুন।'
            : 'An error occurred. Please try again.');
  }
}
