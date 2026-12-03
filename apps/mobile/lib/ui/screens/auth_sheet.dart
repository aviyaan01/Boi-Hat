import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../../core/app_theme.dart';
import '../../core/auth_localizations.dart';
import '../../core/auth_validators.dart';
import '../../providers/auth_provider.dart';
import '../widgets/server_config_dialog.dart';

enum _AuthViewMode {
  authTabs,
  recoveryCodes,
  forgotPassword,
}

class AuthSheet extends StatefulWidget {
  final bool initialIsSignup;
  const AuthSheet({super.key, this.initialIsSignup = true});

  static Future<void> show(BuildContext context, {bool isSignup = true}) {
    return showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => AuthSheet(initialIsSignup: isSignup),
    );
  }

  @override
  State<AuthSheet> createState() => _AuthSheetState();
}

class _AuthSheetState extends State<AuthSheet> {
  late bool _isSignup;
  _AuthViewMode _viewMode = _AuthViewMode.authTabs;

  // Signup controllers
  final TextEditingController _nameController = TextEditingController();
  final TextEditingController _signupUsernameController = TextEditingController();
  final TextEditingController _signupPasswordController = TextEditingController();
  final TextEditingController _signupConfirmPasswordController = TextEditingController();

  // Login controllers
  final TextEditingController _loginUsernameController = TextEditingController();
  final TextEditingController _loginPasswordController = TextEditingController();

  // Forgot password / recovery controllers
  final TextEditingController _recoverUsernameController = TextEditingController();
  final TextEditingController _recoverCodeController = TextEditingController();
  final TextEditingController _recoverNewPasswordController = TextEditingController();
  final TextEditingController _recoverConfirmPasswordController = TextEditingController();

  // Password visibility toggles
  bool _obscureSignupPassword = true;
  bool _obscureSignupConfirm = true;
  bool _obscureLoginPassword = true;
  bool _obscureRecoverPassword = true;
  bool _obscureRecoverConfirm = true;

  // Live username availability state
  Timer? _debounceTimer;
  int _activeUsernameCheckSeq = 0;
  bool _isCheckingUsername = false;
  bool? _usernameAvailable;
  bool _usernameInconclusive = false;
  String? _usernameMessage;

  // Recovery codes state (shown once after signup)
  List<String> _recoveryCodes = [];
  bool _savedCodesChecked = false;
  bool _copiedFeedback = false;

  String? _localError;
  String? _successMessage;

  @override
  void initState() {
    super.initState();
    _isSignup = widget.initialIsSignup;
  }

  @override
  void dispose() {
    _debounceTimer?.cancel();
    _nameController.dispose();
    _signupUsernameController.dispose();
    _signupPasswordController.dispose();
    _signupConfirmPasswordController.dispose();
    _loginUsernameController.dispose();
    _loginPasswordController.dispose();
    _recoverUsernameController.dispose();
    _recoverCodeController.dispose();
    _recoverNewPasswordController.dispose();
    _recoverConfirmPasswordController.dispose();
    super.dispose();
  }

  // ==========================================================================
  // Live Username Availability Check (500ms debounce, cancellation & retry)
  // ==========================================================================
  Future<void> _runUsernameCheck(String username) async {
    final currentSeq = ++_activeUsernameCheckSeq;
    final auth = Provider.of<AuthProvider>(context, listen: false);
    final res = await auth.checkUsernameAvailable(username);

    if (!mounted || currentSeq != _activeUsernameCheckSeq) return;
    if (_signupUsernameController.text.trim().toLowerCase() != username) return;

    final isInconclusive = res['inconclusive'] == true || res['available'] == null;
    setState(() {
      _isCheckingUsername = false;
      _usernameInconclusive = isInconclusive;
      _usernameAvailable = isInconclusive ? null : (res['available'] == true);
      _usernameMessage = res['message']?.toString();
    });
  }

  void _onSignupUsernameChanged(String rawVal) {
    final lower = rawVal.trim().toLowerCase();
    _debounceTimer?.cancel();
    _activeUsernameCheckSeq++;

    setState(() {
      _localError = null;
      _usernameAvailable = null;
      _usernameInconclusive = false;
      _usernameMessage = null;
    });

    final syntaxError = AuthValidators.validateUsername(lower);
    if (syntaxError != null) {
      setState(() {
        _isCheckingUsername = false;
        _usernameMessage = syntaxError;
      });
      return;
    }

    setState(() {
      _isCheckingUsername = true;
      _usernameMessage = AuthLocalizations.usernameChecking;
    });

    _debounceTimer = Timer(const Duration(milliseconds: 500), () {
      if (!mounted) return;
      _runUsernameCheck(lower);
    });
  }

  bool get _canSubmitSignup {
    final nameErr = AuthValidators.validateName(_nameController.text);
    final userErr = AuthValidators.validateUsername(_signupUsernameController.text);
    final passErr = AuthValidators.validatePassword(
      _signupPasswordController.text,
      username: _signupUsernameController.text,
    );
    final confirmErr = AuthValidators.validateConfirmPassword(
      _signupPasswordController.text,
      _signupConfirmPasswordController.text,
    );

    final usernameReady = _usernameAvailable == true || _usernameInconclusive;
    return nameErr == null &&
        userErr == null &&
        usernameReady &&
        !_isCheckingUsername &&
        passErr == null &&
        confirmErr == null;
  }

  // ==========================================================================
  // Actions
  // ==========================================================================
  Future<void> _handleSignup() async {
    final nameErr = AuthValidators.validateName(_nameController.text);
    final userErr = AuthValidators.validateUsername(_signupUsernameController.text);
    final passErr = AuthValidators.validatePassword(
      _signupPasswordController.text,
      username: _signupUsernameController.text,
    );
    final confirmErr = AuthValidators.validateConfirmPassword(
      _signupPasswordController.text,
      _signupConfirmPasswordController.text,
    );

    final firstErr = nameErr ?? userErr ?? passErr ?? confirmErr;
    if (firstErr != null) {
      setState(() => _localError = firstErr);
      return;
    }

    setState(() {
      _localError = null;
      _successMessage = null;
    });

    final auth = Provider.of<AuthProvider>(context, listen: false);
    final codes = await auth.signup(
      fullName: _nameController.text,
      username: _signupUsernameController.text,
      password: _signupPasswordController.text,
    );

    if (!mounted) return;
    if (codes != null) {
      setState(() {
        _recoveryCodes = codes;
        _savedCodesChecked = false;
        _copiedFeedback = false;
        _viewMode = _AuthViewMode.recoveryCodes;
      });
    } else if (auth.errorMessage != null) {
      setState(() => _localError = auth.errorMessage);
    }
  }

  Future<void> _handleLogin() async {
    final username = _loginUsernameController.text.trim().toLowerCase();
    final password = _loginPasswordController.text;

    if (username.length < 3) {
      setState(() => _localError = 'সঠিক ইউজারনেম লিখুন (Enter your username)');
      return;
    }
    if (password.isEmpty) {
      setState(() => _localError = 'পাসওয়ার্ড লিখুন (Enter your password)');
      return;
    }

    setState(() {
      _localError = null;
      _successMessage = null;
    });

    final auth = Provider.of<AuthProvider>(context, listen: false);
    final ok = await auth.login(username: username, password: password);

    if (!mounted) return;
    if (ok) {
      Navigator.of(context).pop();
    } else if (auth.errorMessage != null) {
      setState(() => _localError = auth.errorMessage);
    }
  }

  Future<void> _handleRecover() async {
    final username = _recoverUsernameController.text.trim().toLowerCase();
    final codeErr = AuthValidators.validateRecoveryCode(_recoverCodeController.text);
    final passErr = AuthValidators.validatePassword(
      _recoverNewPasswordController.text,
      username: username,
    );
    final confirmErr = AuthValidators.validateConfirmPassword(
      _recoverNewPasswordController.text,
      _recoverConfirmPasswordController.text,
    );

    if (username.length < 3) {
      setState(() => _localError = 'সঠিক ইউজারনেম লিখুন (Enter your username)');
      return;
    }
    final firstErr = codeErr ?? passErr ?? confirmErr;
    if (firstErr != null) {
      setState(() => _localError = firstErr);
      return;
    }

    setState(() {
      _localError = null;
      _successMessage = null;
    });

    final auth = Provider.of<AuthProvider>(context, listen: false);
    final ok = await auth.recoverAccount(
      username: username,
      recoveryCode: _recoverCodeController.text,
      newPassword: _recoverNewPasswordController.text,
    );

    if (!mounted) return;
    if (ok) {
      setState(() {
        _viewMode = _AuthViewMode.authTabs;
        _isSignup = false;
        _loginUsernameController.text = username;
        _loginPasswordController.clear();
        _recoverCodeController.clear();
        _recoverNewPasswordController.clear();
        _recoverConfirmPasswordController.clear();
        _successMessage = AuthLocalizations.passwordResetSuccess;
      });
    } else if (auth.errorMessage != null) {
      setState(() => _localError = auth.errorMessage);
    }
  }

  Future<void> _copyRecoveryCodes() async {
    final text = _recoveryCodes.join('\n');
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    setState(() => _copiedFeedback = true);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(AuthLocalizations.codesCopiedNotice),
        backgroundColor: AppTheme.primary,
      ),
    );
  }

  // ==========================================================================
  // Build
  // ==========================================================================
  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;

    return PopScope(
      canPop: _viewMode != _AuthViewMode.recoveryCodes || _savedCodesChecked,
      child: Container(
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: EdgeInsets.fromLTRB(20, 12, 20, 24 + bottomInset),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  margin: const EdgeInsets.only(bottom: 16),
                  decoration: BoxDecoration(
                    color: Colors.grey.shade300,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              if (_viewMode == _AuthViewMode.recoveryCodes)
                _buildRecoveryCodesView()
              else if (_viewMode == _AuthViewMode.forgotPassword)
                _buildForgotPasswordView(auth.isLoading)
              else
                _buildAuthTabsView(auth.isLoading),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildErrorBanner() {
    if (_localError == null) return const SizedBox.shrink();
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.red.shade50,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: Colors.red.shade200),
      ),
      child: Row(
        children: [
          Icon(Icons.error_outline, color: Colors.red.shade700, size: 20),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              _localError!,
              style: TextStyle(color: Colors.red.shade800, fontSize: 13),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSuccessBanner() {
    if (_successMessage == null) return const SizedBox.shrink();
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.green.shade50,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: Colors.green.shade200),
      ),
      child: Row(
        children: [
          Icon(Icons.check_circle_outline, color: Colors.green.shade700, size: 20),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              _successMessage!,
              style: TextStyle(color: Colors.green.shade800, fontSize: 13),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildAuthTabsView(bool isLoading) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    AuthLocalizations.welcomeTitle,
                    style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    AuthLocalizations.welcomeSubtitle,
                    style: TextStyle(fontSize: 13, color: Colors.grey.shade600),
                  ),
                ],
              ),
            ),
            if (kDebugMode)
              IconButton(
                tooltip: AuthLocalizations.serverConfig,
                icon: const Icon(Icons.settings_outlined, size: 20),
                onPressed: () => ServerConfigDialog.show(context),
              ),
          ],
        ),
        const SizedBox(height: 16),
        // Tabs: New Account | Login
        Container(
          padding: const EdgeInsets.all(4),
          decoration: BoxDecoration(
            color: Colors.grey.shade100,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(
            children: [
              Expanded(
                child: GestureDetector(
                  onTap: () => setState(() {
                    _isSignup = true;
                    _localError = null;
                    _successMessage = null;
                  }),
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 10),
                    decoration: BoxDecoration(
                      color: _isSignup ? AppTheme.primary : Colors.transparent,
                      borderRadius: BorderRadius.circular(9),
                    ),
                    alignment: Alignment.center,
                    child: Text(
                      AuthLocalizations.tabSignUp,
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
                        color: _isSignup ? Colors.white : Colors.grey.shade700,
                      ),
                    ),
                  ),
                ),
              ),
              Expanded(
                child: GestureDetector(
                  onTap: () => setState(() {
                    _isSignup = false;
                    _localError = null;
                    _successMessage = null;
                  }),
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 10),
                    decoration: BoxDecoration(
                      color: !_isSignup ? AppTheme.primary : Colors.transparent,
                      borderRadius: BorderRadius.circular(9),
                    ),
                    alignment: Alignment.center,
                    child: Text(
                      AuthLocalizations.tabLogin,
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
                        color: !_isSignup ? Colors.white : Colors.grey.shade700,
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        _buildSuccessBanner(),
        _buildErrorBanner(),
        if (_isSignup) _buildSignupForm(isLoading) else _buildLoginForm(isLoading),
      ],
    );
  }

  Widget _buildSignupForm(bool isLoading) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _nameController,
          textInputAction: TextInputAction.next,
          onChanged: (_) => setState(() => _localError = null),
          decoration: InputDecoration(
            labelText: AuthLocalizations.fullNameLabel,
            hintText: AuthLocalizations.fullNameHint,
            prefixIcon: const Icon(Icons.person_outline),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _signupUsernameController,
          textInputAction: TextInputAction.next,
          autocorrect: false,
          onChanged: _onSignupUsernameChanged,
          decoration: InputDecoration(
            labelText: AuthLocalizations.usernameLabel,
            hintText: AuthLocalizations.usernameHint,
            prefixIcon: const Icon(Icons.alternate_email),
            suffixIcon: _isCheckingUsername
                ? const Padding(
                    padding: EdgeInsets.all(12),
                    child: SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                  )
                : _usernameAvailable == true
                    ? const Icon(Icons.check_circle, color: AppTheme.primary)
                    : _usernameAvailable == false
                        ? const Icon(Icons.cancel, color: Colors.red)
                        : null,
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        if (_usernameMessage != null)
          Padding(
            padding: const EdgeInsets.only(top: 6, left: 4),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    _usernameMessage!,
                    style: TextStyle(
                      fontSize: 12,
                      color: _usernameAvailable == true
                          ? AppTheme.primary
                          : _usernameInconclusive
                              ? Colors.orange.shade800
                              : Colors.red.shade700,
                    ),
                  ),
                ),
                if (_usernameInconclusive)
                  TextButton(
                    onPressed: () =>
                        _runUsernameCheck(_signupUsernameController.text.trim().toLowerCase()),
                    child: Text(AuthLocalizations.retryCheck),
                  ),
              ],
            ),
          ),
        const SizedBox(height: 12),
        TextField(
          controller: _signupPasswordController,
          obscureText: _obscureSignupPassword,
          textInputAction: TextInputAction.next,
          onChanged: (_) => setState(() => _localError = null),
          decoration: InputDecoration(
            labelText: AuthLocalizations.passwordLabel,
            hintText: AuthLocalizations.passwordHint,
            prefixIcon: const Icon(Icons.lock_outline),
            suffixIcon: IconButton(
              icon: Icon(_obscureSignupPassword ? Icons.visibility_off : Icons.visibility),
              onPressed: () => setState(() => _obscureSignupPassword = !_obscureSignupPassword),
            ),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _signupConfirmPasswordController,
          obscureText: _obscureSignupConfirm,
          textInputAction: TextInputAction.done,
          onChanged: (_) => setState(() => _localError = null),
          onSubmitted: (_) => _canSubmitSignup && !isLoading ? _handleSignup() : null,
          decoration: InputDecoration(
            labelText: AuthLocalizations.confirmPasswordLabel,
            hintText: AuthLocalizations.confirmPasswordHint,
            prefixIcon: const Icon(Icons.lock_outline),
            suffixIcon: IconButton(
              icon: Icon(_obscureSignupConfirm ? Icons.visibility_off : Icons.visibility),
              onPressed: () => setState(() => _obscureSignupConfirm = !_obscureSignupConfirm),
            ),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        const SizedBox(height: 18),
        ElevatedButton(
          onPressed: (_canSubmitSignup && !isLoading) ? _handleSignup : null,
          style: ElevatedButton.styleFrom(
            backgroundColor: AppTheme.primary,
            foregroundColor: Colors.white,
            padding: const EdgeInsets.symmetric(vertical: 14),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          ),
          child: isLoading
              ? const SizedBox(
                  height: 20,
                  width: 20,
                  child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2),
                )
              : Text(
                  AuthLocalizations.createAccountBtn,
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                ),
        ),
        const SizedBox(height: 8),
        TextButton(
          onPressed: () => setState(() {
            _isSignup = false;
            _localError = null;
          }),
          child: Text(AuthLocalizations.alreadyHaveAccount),
        ),
      ],
    );
  }

  Widget _buildLoginForm(bool isLoading) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _loginUsernameController,
          textInputAction: TextInputAction.next,
          autocorrect: false,
          onChanged: (_) => setState(() => _localError = null),
          decoration: InputDecoration(
            labelText: AuthLocalizations.usernameLabel,
            hintText: AuthLocalizations.usernameHint,
            prefixIcon: const Icon(Icons.alternate_email),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _loginPasswordController,
          obscureText: _obscureLoginPassword,
          textInputAction: TextInputAction.done,
          onChanged: (_) => setState(() => _localError = null),
          onSubmitted: (_) => !isLoading ? _handleLogin() : null,
          decoration: InputDecoration(
            labelText: AuthLocalizations.passwordLabel,
            prefixIcon: const Icon(Icons.lock_outline),
            suffixIcon: IconButton(
              icon: Icon(_obscureLoginPassword ? Icons.visibility_off : Icons.visibility),
              onPressed: () => setState(() => _obscureLoginPassword = !_obscureLoginPassword),
            ),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(
            onPressed: () => setState(() {
              _recoverUsernameController.text = _loginUsernameController.text.trim();
              _localError = null;
              _successMessage = null;
              _viewMode = _AuthViewMode.forgotPassword;
            }),
            child: Text(AuthLocalizations.forgotPasswordBtn),
          ),
        ),
        const SizedBox(height: 6),
        ElevatedButton(
          onPressed: isLoading ? null : _handleLogin,
          style: ElevatedButton.styleFrom(
            backgroundColor: AppTheme.primary,
            foregroundColor: Colors.white,
            padding: const EdgeInsets.symmetric(vertical: 14),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          ),
          child: isLoading
              ? const SizedBox(
                  height: 20,
                  width: 20,
                  child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2),
                )
              : Text(
                  AuthLocalizations.loginBtn,
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                ),
        ),
        const SizedBox(height: 8),
        TextButton(
          onPressed: () => setState(() {
            _isSignup = true;
            _localError = null;
          }),
          child: Text(AuthLocalizations.needAccount),
        ),
      ],
    );
  }

  Widget _buildRecoveryCodesView() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Icon(Icons.key_rounded, color: AppTheme.primary, size: 40),
        const SizedBox(height: 8),
        Text(
          AuthLocalizations.recoveryTitle,
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 6),
        Text(
          AuthLocalizations.recoverySubtitle,
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 13, color: Colors.grey.shade700),
        ),
        const SizedBox(height: 16),
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: Colors.grey.shade100,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: Colors.grey.shade300),
          ),
          child: Wrap(
            spacing: 8,
            runSpacing: 8,
            alignment: WrapAlignment.center,
            children: _recoveryCodes
                .map(
                  (code) => Container(
                    width: 130,
                    padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 10),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: Colors.grey.shade300),
                    ),
                    child: Text(
                      code,
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontFamily: 'monospace',
                        fontWeight: FontWeight.bold,
                        fontSize: 14,
                        letterSpacing: 1,
                      ),
                    ),
                  ),
                )
                .toList(),
          ),
        ),
        const SizedBox(height: 12),
        OutlinedButton.icon(
          onPressed: _copyRecoveryCodes,
          icon: Icon(_copiedFeedback ? Icons.check : Icons.copy),
          label: Text(
            _copiedFeedback ? AuthLocalizations.codesCopiedNotice : AuthLocalizations.copyCodesBtn,
          ),
        ),
        const SizedBox(height: 8),
        CheckboxListTile(
          value: _savedCodesChecked,
          onChanged: (v) => setState(() => _savedCodesChecked = v ?? false),
          controlAffinity: ListTileControlAffinity.leading,
          contentPadding: EdgeInsets.zero,
          activeColor: AppTheme.primary,
          title: Text(
            AuthLocalizations.savedCodesCheckbox,
            style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
          ),
        ),
        const SizedBox(height: 8),
        ElevatedButton(
          onPressed: _savedCodesChecked ? () => Navigator.of(context).pop() : null,
          style: ElevatedButton.styleFrom(
            backgroundColor: AppTheme.primary,
            foregroundColor: Colors.white,
            padding: const EdgeInsets.symmetric(vertical: 14),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          ),
          child: Text(
            AuthLocalizations.continueBtn,
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
          ),
        ),
      ],
    );
  }

  Widget _buildForgotPasswordView(bool isLoading) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          AuthLocalizations.recoverTitle,
          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 4),
        Text(
          AuthLocalizations.recoverSubtitle,
          style: TextStyle(fontSize: 13, color: Colors.grey.shade700),
        ),
        const SizedBox(height: 16),
        _buildErrorBanner(),
        TextField(
          controller: _recoverUsernameController,
          autocorrect: false,
          textInputAction: TextInputAction.next,
          onChanged: (_) => setState(() => _localError = null),
          decoration: InputDecoration(
            labelText: AuthLocalizations.usernameLabel,
            hintText: AuthLocalizations.usernameHint,
            prefixIcon: const Icon(Icons.alternate_email),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _recoverCodeController,
          autocorrect: false,
          textCapitalization: TextCapitalization.characters,
          textInputAction: TextInputAction.next,
          onChanged: (_) => setState(() => _localError = null),
          decoration: InputDecoration(
            labelText: AuthLocalizations.recoveryCodeLabel,
            hintText: AuthLocalizations.recoveryCodeHint,
            prefixIcon: const Icon(Icons.key_outlined),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _recoverNewPasswordController,
          obscureText: _obscureRecoverPassword,
          textInputAction: TextInputAction.next,
          onChanged: (_) => setState(() => _localError = null),
          decoration: InputDecoration(
            labelText: AuthLocalizations.newPasswordLabel,
            hintText: AuthLocalizations.passwordHint,
            prefixIcon: const Icon(Icons.lock_outline),
            suffixIcon: IconButton(
              icon: Icon(_obscureRecoverPassword ? Icons.visibility_off : Icons.visibility),
              onPressed: () => setState(() => _obscureRecoverPassword = !_obscureRecoverPassword),
            ),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _recoverConfirmPasswordController,
          obscureText: _obscureRecoverConfirm,
          textInputAction: TextInputAction.done,
          onChanged: (_) => setState(() => _localError = null),
          onSubmitted: (_) => !isLoading ? _handleRecover() : null,
          decoration: InputDecoration(
            labelText: AuthLocalizations.confirmPasswordLabel,
            hintText: AuthLocalizations.confirmPasswordHint,
            prefixIcon: const Icon(Icons.lock_outline),
            suffixIcon: IconButton(
              icon: Icon(_obscureRecoverConfirm ? Icons.visibility_off : Icons.visibility),
              onPressed: () => setState(() => _obscureRecoverConfirm = !_obscureRecoverConfirm),
            ),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        const SizedBox(height: 18),
        ElevatedButton(
          onPressed: isLoading ? null : _handleRecover,
          style: ElevatedButton.styleFrom(
            backgroundColor: AppTheme.primary,
            foregroundColor: Colors.white,
            padding: const EdgeInsets.symmetric(vertical: 14),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          ),
          child: isLoading
              ? const SizedBox(
                  height: 20,
                  width: 20,
                  child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2),
                )
              : Text(
                  AuthLocalizations.resetPasswordBtn,
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                ),
        ),
        const SizedBox(height: 8),
        TextButton(
          onPressed: () => setState(() {
            _viewMode = _AuthViewMode.authTabs;
            _isSignup = false;
            _localError = null;
          }),
          child: Text(AuthLocalizations.backToLogin),
        ),
      ],
    );
  }
}
