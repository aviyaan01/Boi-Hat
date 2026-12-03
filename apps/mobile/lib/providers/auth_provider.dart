import 'package:flutter/foundation.dart';
import '../core/api_client.dart';
import '../core/auth_localizations.dart';
import '../data/models/user_model.dart';

class AuthProvider extends ChangeNotifier {
  UserModel? _user;
  String? _token;
  bool _isLoading = false;
  String? _errorMessage;

  UserModel? get user => _user;
  String? get token => _token;
  bool get isAuthenticated => _token != null && _user != null;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;

  AuthProvider() {
    _init();
  }

  Future<void> _init() async {
    _token = await ApiClient.getToken();
    if (_token != null) {
      try {
        final data = await ApiClient.get('/users/me');
        if (data != null && data is Map<String, dynamic>) {
          _user = UserModel.fromJson(data);
        }
      } catch (_) {
        // Access token might be expired; attempt token refresh
        final refreshToken = await ApiClient.getRefreshToken();
        if (refreshToken != null) {
          try {
            final res = await ApiClient.post('/auth/refresh', {'refreshToken': refreshToken});
            if (res is Map && res['accessToken'] != null) {
              _token = res['accessToken'].toString();
              await ApiClient.setToken(_token!);
              if (res['refreshToken'] != null) {
                await ApiClient.setRefreshToken(res['refreshToken'].toString());
              }
              final me = await ApiClient.get('/users/me');
              if (me != null && me is Map<String, dynamic>) {
                _user = UserModel.fromJson(me);
              }
            }
          } catch (_) {
            await ApiClient.removeTokens();
            _token = null;
            _user = null;
          }
        }
      }
    }
    notifyListeners();
  }

  void clearError() {
    _errorMessage = null;
    notifyListeners();
  }

  // ==========================================================================
  // Live Username Availability Check
  // ==========================================================================
  Future<Map<String, dynamic>> checkUsernameAvailable(String username) async {
    try {
      final res = await ApiClient.getUsernameAvailable(username);
      if (res is Map<String, dynamic>) {
        return res;
      }
      return {
        'available': null,
        'inconclusive': true,
        'message': AuthLocalizations.usernameInconclusive,
      };
    } catch (e) {
      debugPrint(
          '[AuthProvider] checkUsernameAvailable caught exception for "$username": $e (${e.runtimeType})');
      return {
        'available': null,
        'inconclusive': true,
        'message': AuthLocalizations.usernameInconclusive,
        'error': e.toString(),
        'errorType': e.runtimeType.toString(),
      };
    }
  }

  // ==========================================================================
  // Signup (username + password -> returns 8 one-time recovery codes)
  // ==========================================================================
  Future<List<String>?> signup({
    required String fullName,
    required String username,
    required String password,
  }) async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();

    try {
      final res = await ApiClient.post('/auth/signup', {
        'full_name': fullName.trim(),
        'username': username.trim().toLowerCase(),
        'password': password,
      });

      List<String> recoveryCodes = [];
      if (res is Map) {
        final accessToken = res['accessToken'] ?? res['token'];
        final refreshToken = res['refreshToken'];
        if (accessToken != null) {
          _token = accessToken.toString();
          await ApiClient.setToken(_token!);
        }
        if (refreshToken != null) {
          await ApiClient.setRefreshToken(refreshToken.toString());
        }
        if (res['user'] != null && res['user'] is Map<String, dynamic>) {
          _user = UserModel.fromJson(res['user']);
        }
        if (res['recovery_codes'] is List) {
          recoveryCodes = (res['recovery_codes'] as List)
              .map((e) => e.toString())
              .toList();
        }
      }

      _isLoading = false;
      notifyListeners();
      return recoveryCodes;
    } catch (e) {
      _isLoading = false;
      _errorMessage = AuthLocalizations.mapError(e);
      notifyListeners();
      return null;
    }
  }

  // ==========================================================================
  // Login (username + password)
  // ==========================================================================
  Future<bool> login({
    required String username,
    required String password,
  }) async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();

    try {
      final res = await ApiClient.post('/auth/login', {
        'username': username.trim().toLowerCase(),
        'password': password,
      });

      if (res is Map) {
        final accessToken = res['accessToken'] ?? res['token'];
        final refreshToken = res['refreshToken'];
        if (accessToken != null) {
          _token = accessToken.toString();
          await ApiClient.setToken(_token!);
        }
        if (refreshToken != null) {
          await ApiClient.setRefreshToken(refreshToken.toString());
        }
        if (res['user'] != null && res['user'] is Map<String, dynamic>) {
          _user = UserModel.fromJson(res['user']);
        }
      }

      _isLoading = false;
      notifyListeners();
      return true;
    } catch (e) {
      _isLoading = false;
      _errorMessage = AuthLocalizations.mapError(e);
      notifyListeners();
      return false;
    }
  }

  // ==========================================================================
  // Account Recovery (username + recovery_code + new_password)
  // ==========================================================================
  Future<bool> recoverAccount({
    required String username,
    required String recoveryCode,
    required String newPassword,
  }) async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();

    try {
      await ApiClient.post('/auth/recover', {
        'username': username.trim().toLowerCase(),
        'recovery_code': recoveryCode.trim(),
        'new_password': newPassword,
      });

      _isLoading = false;
      notifyListeners();
      return true;
    } catch (e) {
      _isLoading = false;
      _errorMessage = AuthLocalizations.mapError(e);
      notifyListeners();
      return false;
    }
  }

  // ==========================================================================
  // Logout
  // ==========================================================================
  Future<void> logout() async {
    try {
      await ApiClient.post('/auth/logout', {});
    } catch (_) {}
    await ApiClient.removeTokens();
    _token = null;
    _user = null;
    notifyListeners();
  }
}
