import 'dart:convert';
import 'dart:io';
import 'package:flutter_image_compress/flutter_image_compress.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';
import 'api_client.dart';

class UploadedImageResult {
  final String url;
  final String? publicId;

  UploadedImageResult({required this.url, this.publicId});

  factory UploadedImageResult.fromJson(Map<String, dynamic> json) {
    return UploadedImageResult(
      url: (json['url'] ?? '').toString(),
      publicId: json['publicId']?.toString(),
    );
  }
}

class UploadHelper {
  static const int _maxFiles = 8;

  static Future<List<UploadedImageResult>> uploadImages(
    List<File> files, {
    String folder = 'boihat/books',
    void Function(double progress)? onProgress,
  }) async {
    if (files.isEmpty) {
      throw Exception('অনুগ্রহ করে অন্তত একটি ছবি নির্বাচন করুন (Please select at least one image)');
    }
    if (files.length > _maxFiles) {
      throw Exception('সর্বোচ্চ $_maxFilesটি ছবি আপলোড করা যাবে (Maximum $_maxFiles images allowed)');
    }

    final token = await ApiClient.getToken();
    if (token == null || token.isEmpty) {
      throw Exception('ছবি আপলোড করতে লগইন করুন (Please sign in to upload images)');
    }

    final uri = Uri.parse('${ApiClient.baseUrl}/uploads/images?folder=${Uri.encodeComponent(folder)}');
    final request = http.MultipartRequest('POST', uri);
    request.headers['Authorization'] = 'Bearer $token';

    onProgress?.call(0.1);

    for (var i = 0; i < files.length; i++) {
      final file = files[i];
      List<int> bytes;
      try {
        final compressed = await FlutterImageCompress.compressWithFile(
          file.absolute.path,
          minWidth: 1600,
          minHeight: 1600,
          quality: 82,
          format: CompressFormat.jpeg,
        );
        bytes = compressed ?? await file.readAsBytes();
      } catch (_) {
        bytes = await file.readAsBytes();
      }

      request.files.add(
        http.MultipartFile.fromBytes(
          'files',
          bytes,
          filename: 'upload_$i.jpg',
          contentType: MediaType('image', 'jpeg'),
        ),
      );
      onProgress?.call(0.1 + (0.4 * (i + 1) / files.length));
    }

    final streamedResponse = await request.send().timeout(const Duration(seconds: 60));
    final response = await http.Response.fromStream(streamedResponse);
    onProgress?.call(1.0);

    Map<String, dynamic> body = {};
    try {
      final decoded = jsonDecode(response.body);
      if (decoded is Map<String, dynamic>) body = decoded;
    } catch (_) {}

    if (response.statusCode >= 200 && response.statusCode < 300) {
      final payload = body['data'] is Map<String, dynamic> ? body['data'] as Map<String, dynamic> : body;
      final list = payload['images'];
      if (list is List) {
        return list
            .whereType<Map<String, dynamic>>()
            .map((e) => UploadedImageResult.fromJson(e))
            .toList();
      }
      return [];
    }

    final serverMsg = body['error'] is Map
        ? body['error']['message']?.toString()
        : body['message']?.toString();

    if (response.statusCode == 401) {
      throw Exception(serverMsg ?? 'সেশন শেষ হয়েছে, অনুগ্রহ করে আবার লগইন করুন (Unauthorized)');
    }
    if (response.statusCode == 413) {
      throw Exception(serverMsg ?? 'ছবির সাইজ ৫ মেগাবাইটের বেশি হতে পারবে না (Image too large)');
    }
    if (response.statusCode == 503) {
      throw Exception(serverMsg ?? 'ছবি আপলোড সার্ভিস সাময়িকভাবে বন্ধ আছে (Upload service unavailable)');
    }

    throw Exception(serverMsg ?? 'ছবি আপলোড ব্যর্থ হয়েছে (HTTP ${response.statusCode})');
  }
}
