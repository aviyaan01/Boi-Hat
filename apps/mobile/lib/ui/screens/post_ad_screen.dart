import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';
import '../../core/api_client.dart';
import '../../core/app_theme.dart';
import '../../providers/auth_provider.dart';
import '../../providers/books_provider.dart';
import 'auth_sheet.dart';

class PostAdScreen extends StatefulWidget {
  final VoidCallback onPostSuccess;

  const PostAdScreen({super.key, required this.onPostSuccess});

  @override
  State<PostAdScreen> createState() => _PostAdScreenState();
}

class _PostAdScreenState extends State<PostAdScreen> {
  static const int _maxFileBytes = 15 * 1024 * 1024; // 15 MB
  static const List<String> _allowedExtensions = ['jpg', 'jpeg', 'png', 'webp'];
  static const List<String> _slotLabels = [
    'সামনের প্রচ্ছদ *',
    'পিছনের প্রচ্ছদ *',
    'বাঁধাই/পাতা *',
    'অতিরিক্ত ছবি (ঐচ্ছিক)',
  ];

  static const List<Map<String, String>> _conditionOptions = [
    {'value': 'new', 'label': 'নতুন'},
    {'value': 'like_new', 'label': 'নতুন মতো'},
    {'value': 'good', 'label': 'ভালো'},
    {'value': 'acceptable', 'label': 'মোটামুটি'},
  ];

  final _formKey = GlobalKey<FormState>();
  final _picker = ImagePicker();

  final TextEditingController _titleController = TextEditingController();
  final TextEditingController _priceController = TextEditingController();
  final TextEditingController _originalPriceController = TextEditingController();
  final TextEditingController _descriptionController = TextEditingController();

  // Exact backend BookCondition enum value: new | like_new | good | acceptable
  String _condition = 'good';
  String? _selectedCategoryId;
  bool _isRare = false;

  // 4 photo slots (slots 0, 1, 2 required; slot 3 optional)
  final List<File?> _selectedPhotos = [null, null, null, null];
  String? _photoError;
  String? _categoryFieldError;

  bool _isSubmitting = false;
  String? _uploadProgressText;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final booksProvider = Provider.of<BooksProvider>(context, listen: false);
      if (booksProvider.categories.isEmpty && !booksProvider.isCategoriesLoading) {
        booksProvider.fetchCategories();
      }
    });
  }

  @override
  void dispose() {
    _titleController.dispose();
    _priceController.dispose();
    _originalPriceController.dispose();
    _descriptionController.dispose();
    super.dispose();
  }

  int get _selectedPhotoCount => _selectedPhotos.where((f) => f != null).length;

  bool get _hasMinimumPhotos => _selectedPhotoCount >= 3;

  Future<void> _pickPhotoForSlot(int slotIndex) async {
    if (_isSubmitting) return;

    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Wrap(
          children: [
            ListTile(
              leading: const Icon(Icons.photo_library_outlined, color: AppTheme.primary),
              title: const Text('গ্যালারি থেকে বাছুন'),
              onTap: () => Navigator.of(ctx).pop(ImageSource.gallery),
            ),
            ListTile(
              leading: const Icon(Icons.camera_alt_outlined, color: AppTheme.primary),
              title: const Text('ক্যামেরা দিয়ে ছবি তুলুন'),
              onTap: () => Navigator.of(ctx).pop(ImageSource.camera),
            ),
          ],
        ),
      ),
    );

    if (source == null || !mounted) return;

    try {
      final picked = await _picker.pickImage(
        source: source,
        imageQuality: 85,
      );
      if (picked == null || !mounted) return;

      final file = File(picked.path);
      final ext = picked.path.split('.').last.toLowerCase();
      if (!_allowedExtensions.contains(ext)) {
        _showSnackError('শুধুমাত্র JPG, PNG অথবা WebP ছবি নির্বাচন করুন।');
        return;
      }

      final size = await file.length();
      if (size > _maxFileBytes) {
        _showSnackError('ছবির সাইজ ১৫ মেগাবাইটের বেশি হতে পারবে না। অন্য ছবি দিন।');
        return;
      }

      setState(() {
        _selectedPhotos[slotIndex] = file;
        _photoError = null;
      });
    } catch (e) {
      debugPrint('[PostAdScreen] Image pick failed for slot $slotIndex: $e');
      if (mounted) {
        _showSnackError('ছবি নির্বাচন করা যায়নি। ক্যামেরা/স্টোরেজ অনুমতি পরীক্ষা করুন।');
      }
    }
  }

  void _removePhotoAtSlot(int slotIndex) {
    if (_isSubmitting) return;
    setState(() {
      _selectedPhotos[slotIndex] = null;
    });
  }

  void _showSnackError(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: Colors.red.shade700,
      ),
    );
  }

  /// Parses raw API validation/error strings into friendly Bangla messages.
  /// Raw error details are logged only via debugPrint.
  String _friendlyListingError(dynamic error) {
    final raw = error.toString().replaceAll('Exception: ', '').trim();
    debugPrint('[PostAdScreen] Raw API error: $raw');
    final lower = raw.toLowerCase();

    if (lower.contains('timeout') ||
        lower.contains('timed out') ||
        lower.contains('502') ||
        lower.contains('503') ||
        lower.contains('504')) {
      return 'সার্ভার চালু হচ্ছে, অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।';
    }
    if (lower.contains('socketexception') || lower.contains('failed host lookup')) {
      return 'সার্ভারে সংযোগ করা যায়নি। ইন্টারনেট সংযোগ পরীক্ষা করুন।';
    }
    if (lower.contains('title_en') || lower.contains('title_bn')) {
      return 'বইয়ের নাম দিন।';
    }
    if (lower.contains('category_ids')) {
      return 'একটি ক্যাটাগরি বেছে নিন।';
    }
    if (lower.contains('condition')) {
      return 'বইয়ের অবস্থা সঠিকভাবে নির্বাচন করুন।';
    }
    if (lower.contains('rare') && lower.contains('5 photos')) {
      return 'দুর্লভ বইয়ের জন্য ব্যাকএন্ডে কমপক্ষে ৫টি ছবি প্রয়োজন। সাধারণ বই হিসেবে পোস্ট করুন অথবা ব্যাকএন্ড সীমা আপডেট করুন।';
    }
    if (lower.contains('minimum of 3') || lower.contains('images')) {
      return 'কমপক্ষে ৩টি ছবি দিন (সামনের প্রচ্ছদ, পিছনের প্রচ্ছদ, বাঁধাই/পাতা)।';
    }
    if (lower.contains('price')) {
      return 'বইয়ের সঠিক বিক্রয় মূল্য দিন।';
    }
    if (lower.contains('description')) {
      return 'বইয়ের সংক্ষিপ্ত বিবরণ লিখুন।';
    }
    if (lower.contains('unauthorized') || lower.contains('401')) {
      return 'আপনার সেশন শেষ হয়ে গেছে। অনুগ্রহ করে আবার লগইন করুন।';
    }
    if (lower.contains('১৫ মেগাবাইট') || lower.contains('15 mb') || lower.contains('file too large')) {
      return 'ছবির সাইজ ১৫ মেগাবাইটের বেশি। ছোট সাইজের ছবি আপলোড করুন।';
    }
    if (lower.contains('অবৈধ ছবির') || lower.contains('jpg, png')) {
      return 'শুধুমাত্র JPG, PNG অথবা WebP ছবি আপলোড করা যাবে।';
    }

    return 'বিজ্ঞাপন প্রকাশ করা যায়নি। অনুগ্রহ করে সব তথ্য যাচাই করে আবার চেষ্টা করুন।';
  }

  Future<void> _handleSubmit() async {
    if (_isSubmitting) return;

    final auth = Provider.of<AuthProvider>(context, listen: false);
    if (!auth.isAuthenticated) {
      AuthSheet.show(context);
      return;
    }

    setState(() {
      _photoError = null;
      _categoryFieldError = null;
    });

    final formValid = _formKey.currentState!.validate();
    bool extraValid = true;

    if (_selectedCategoryId == null || _selectedCategoryId!.isEmpty) {
      setState(() => _categoryFieldError = 'একটি ক্যাটাগরি বেছে নিন');
      extraValid = false;
    }

    if (!_hasMinimumPhotos) {
      setState(() => _photoError = 'কমপক্ষে ৩টি ছবি দিন (সামনের প্রচ্ছদ, পিছনের প্রচ্ছদ, বাঁধাই/পাতা)');
      extraValid = false;
    }

    if (!formValid || !extraValid) return;

    final title = _titleController.text.trim();
    final description = _descriptionController.text.trim();
    final price = double.tryParse(_priceController.text.trim());
    final origPriceRaw = _originalPriceController.text.trim();
    final origPrice = origPriceRaw.isEmpty ? null : double.tryParse(origPriceRaw);

    if (price == null || price < 1) {
      _showSnackError('বইয়ের সঠিক বিক্রয় মূল্য দিন।');
      return;
    }

    final filesToUpload = _selectedPhotos.whereType<File>().toList();

    setState(() {
      _isSubmitting = true;
      _uploadProgressText = 'ছবি আপলোড হচ্ছে (০/${filesToUpload.length})...';
    });

    try {
      // 1. Upload each selected photo via multipart POST /uploads/image
      final List<String> uploadedUrls = [];
      for (int i = 0; i < filesToUpload.length; i++) {
        if (!mounted) return;
        setState(() {
          _uploadProgressText = 'ছবি আপলোড হচ্ছে (${i + 1}/${filesToUpload.length})...';
        });
        final url = await ApiClient.uploadImage(filesToUpload[i]);
        uploadedUrls.add(url);
      }

      if (!mounted) return;
      setState(() {
        _uploadProgressText = 'বিজ্ঞাপন প্রকাশ করা হচ্ছে...';
      });

      // 2. Build payload matching CreateBookDto exactly (no author_name, exact lowercase condition)
      final Map<String, dynamic> payload = {
        'title_en': title,
        'title_bn': title,
        'category_ids': <String>[_selectedCategoryId!],
        'description': description,
        'condition': _condition,
        'price': price,
        'is_rare': _isRare,
        'images': uploadedUrls,
      };
      if (origPrice != null && origPrice > 0) {
        payload['original_price'] = origPrice;
      }

      final booksProvider = Provider.of<BooksProvider>(context, listen: false);
      await booksProvider.postBook(payload);

      if (!mounted) return;
      setState(() {
        _isSubmitting = false;
        _uploadProgressText = null;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('বইটির বিজ্ঞাপন সফলভাবে পোস্ট করা হয়েছে!'),
          backgroundColor: AppTheme.primary,
        ),
      );
      widget.onPostSuccess();
    } catch (e) {
      // Keep selected photos so user can retry without re-selecting
      if (!mounted) return;
      setState(() {
        _isSubmitting = false;
        _uploadProgressText = null;
      });
      _showSnackError(_friendlyListingError(e));
    }
  }

  Widget _buildCategorySection(BooksProvider booksProvider) {
    if (booksProvider.isCategoriesLoading) {
      return Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          border: Border.all(color: Colors.grey.shade300),
          borderRadius: BorderRadius.circular(12),
        ),
        child: const Row(
          children: [
            SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
            SizedBox(width: 12),
            Expanded(
              child: Text(
                'ক্যাটাগরি লোড হচ্ছে... (সার্ভার চালু হতে ৩০-৬০ সেকেন্ড লাগতে পারে)',
                style: TextStyle(fontSize: 13, color: AppTheme.textSecondary),
              ),
            ),
          ],
        ),
      );
    }

    if (booksProvider.categoriesError != null) {
      return Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: Colors.red.shade50,
          border: Border.all(color: Colors.red.shade200),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          children: [
            Icon(Icons.error_outline, color: Colors.red.shade700, size: 20),
            const SizedBox(width: 10),
            const Expanded(
              child: Text(
                'ক্যাটাগরি লোড করা যায়নি। আবার চেষ্টা করুন।',
                style: TextStyle(fontSize: 13),
              ),
            ),
            TextButton(
              onPressed: () => booksProvider.fetchCategories(),
              child: const Text('আবার চেষ্টা করুন'),
            ),
          ],
        ),
      );
    }

    if (booksProvider.categories.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: Colors.amber.shade50,
          border: Border.all(color: Colors.amber.shade200),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          children: [
            Icon(Icons.info_outline, color: Colors.amber.shade800, size: 20),
            const SizedBox(width: 10),
            const Expanded(
              child: Text(
                'কোনো ক্যাটাগরি পাওয়া যায়নি।',
                style: TextStyle(fontSize: 13),
              ),
            ),
            TextButton(
              onPressed: () => booksProvider.fetchCategories(),
              child: const Text('রিফ্রেশ করুন'),
            ),
          ],
        ),
      );
    }

    final validSelection = booksProvider.categories.any((c) => c.id == _selectedCategoryId)
        ? _selectedCategoryId
        : null;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        DropdownButtonFormField<String>(
          initialValue: validSelection,
          isExpanded: true,
          decoration: InputDecoration(
            labelText: 'বিষয় বা ক্যাটাগরি *',
            prefixIcon: const Icon(Icons.category, color: AppTheme.primary),
            errorText: _categoryFieldError,
          ),
          items: booksProvider.categories.map((c) {
            final en = c.nameEn ?? '';
            final label = (en.isNotEmpty && en != c.nameBn)
                ? '${c.nameBn} ($en)'
                : c.nameBn;
            return DropdownMenuItem<String>(
              value: c.id,
              child: Text(label, overflow: TextOverflow.ellipsis),
            );
          }).toList(),
          onChanged: _isSubmitting
              ? null
              : (val) => setState(() {
                    _selectedCategoryId = val;
                    _categoryFieldError = null;
                  }),
          validator: (val) => val == null || val.isEmpty ? 'একটি ক্যাটাগরি বেছে নিন' : null,
        ),
      ],
    );
  }

  Widget _buildPhotoPickerSection() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            const Text(
              'বইয়ের ছবি (কমপক্ষে ৩টি, সর্বোচ্চ ৪টি) *',
              style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
            ),
            Text(
              '$_selectedPhotoCount/4',
              style: TextStyle(
                fontWeight: FontWeight.bold,
                fontSize: 13,
                color: _hasMinimumPhotos ? AppTheme.primary : Colors.orange.shade800,
              ),
            ),
          ],
        ),
        const SizedBox(height: 4),
        const Text(
          'প্রতিটি ছবি সর্বোচ্চ ১৫ MB (JPG, PNG, WebP)',
          style: TextStyle(fontSize: 11, color: AppTheme.textSecondary),
        ),
        const SizedBox(height: 10),
        GridView.builder(
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          itemCount: 4,
          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 2,
            crossAxisSpacing: 10,
            mainAxisSpacing: 10,
            childAspectRatio: 1.25,
          ),
          itemBuilder: (context, index) {
            final file = _selectedPhotos[index];
            final label = _slotLabels[index];

            return GestureDetector(
              onTap: () => _pickPhotoForSlot(index),
              child: Container(
                decoration: BoxDecoration(
                  color: Colors.grey.shade100,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(
                    color: file != null
                        ? AppTheme.primary
                        : (index < 3 && _photoError != null)
                            ? Colors.red.shade400
                            : Colors.grey.shade300,
                    width: file != null ? 1.5 : 1,
                  ),
                ),
                clipBehavior: Clip.antiAlias,
                child: file != null
                    ? Stack(
                        fit: StackFit.expand,
                        children: [
                          Image.file(file, fit: BoxFit.cover),
                          Positioned(
                            top: 4,
                            right: 4,
                            child: InkWell(
                              onTap: () => _removePhotoAtSlot(index),
                              child: Container(
                                padding: const EdgeInsets.all(4),
                                decoration: const BoxDecoration(
                                  color: Colors.black54,
                                  shape: BoxShape.circle,
                                ),
                                child: const Icon(Icons.close, color: Colors.white, size: 16),
                              ),
                            ),
                          ),
                          Positioned(
                            bottom: 0,
                            left: 0,
                            right: 0,
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                              color: Colors.black54,
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      label,
                                      style: const TextStyle(color: Colors.white, fontSize: 11),
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                  const Icon(Icons.edit, color: Colors.white70, size: 13),
                                ],
                              ),
                            ),
                          ),
                        ],
                      )
                    : Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Icon(
                            Icons.add_a_photo_outlined,
                            color: index < 3 ? AppTheme.primary : AppTheme.textSecondary,
                            size: 26,
                          ),
                          const SizedBox(height: 6),
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 6),
                            child: Text(
                              label,
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: index < 3 ? FontWeight.w600 : FontWeight.normal,
                                color: index < 3 ? AppTheme.textPrimary : AppTheme.textSecondary,
                              ),
                            ),
                          ),
                        ],
                      ),
              ),
            );
          },
        ),
        if (_photoError != null)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(
              _photoError!,
              style: TextStyle(color: Colors.red.shade700, fontSize: 12),
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final auth = Provider.of<AuthProvider>(context);
    final booksProvider = Provider.of<BooksProvider>(context);

    if (!auth.isAuthenticated) {
      return Scaffold(
        appBar: AppBar(title: const Text('বই বিক্রি করুন')),
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24.0),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const Icon(Icons.lock_outline, size: 64, color: AppTheme.primary),
                const SizedBox(height: 16),
                const Text(
                  'বিজ্ঞাপন দিতে সাইন ইন করুন',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 8),
                const Text(
                  'আপনার পুরনো বই বিক্রি করতে ইউজারনেম ও পাসওয়ার্ড দিয়ে সাইন ইন করুন।',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: AppTheme.textSecondary),
                ),
                const SizedBox(height: 24),
                ElevatedButton(
                  onPressed: () => AuthSheet.show(context),
                  child: const Text('সাইন ইন / রেজিস্ট্রেশন করুন'),
                ),
              ],
            ),
          ),
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(
        title: const Text('বই বিক্রি করুন (বিজ্ঞাপন পোস্ট)'),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16.0),
        child: Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Book Title (sent as title_en and title_bn)
              TextFormField(
                controller: _titleController,
                decoration: const InputDecoration(
                  labelText: 'বইয়ের নাম *',
                  hintText: 'যেমন: চাঁদের পাহাড়, সঞ্চয়িতা',
                  prefixIcon: Icon(Icons.book, color: AppTheme.primary),
                ),
                validator: (val) =>
                    val == null || val.trim().isEmpty ? 'বইয়ের নাম দিন' : null,
              ),
              const SizedBox(height: 16),

              // Category Dropdown (with loading, error/retry, and empty states)
              _buildCategorySection(booksProvider),
              const SizedBox(height: 16),

              // Condition Chips (exact backend enum values: new, like_new, good, acceptable)
              const Text(
                'বইয়ের অবস্থা (Condition) *',
                style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: _conditionOptions.map((opt) {
                  final value = opt['value']!;
                  final label = opt['label']!;
                  return ChoiceChip(
                    label: Text(label),
                    selected: _condition == value,
                    selectedColor: AppTheme.primaryContainer,
                    onSelected: _isSubmitting
                        ? null
                        : (_) => setState(() => _condition = value),
                  );
                }).toList(),
              ),
              const SizedBox(height: 16),

              // Price & Original Price (MRP)
              Row(
                children: [
                  Expanded(
                    child: TextFormField(
                      controller: _priceController,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(
                        labelText: 'বিক্রয় মূল্য (৳) *',
                        prefixIcon: Icon(Icons.attach_money, color: AppTheme.primary),
                      ),
                      validator: (val) {
                        if (val == null || val.trim().isEmpty) return 'মূল্য দিন';
                        final parsed = double.tryParse(val.trim());
                        if (parsed == null || parsed < 1) return 'সঠিক মূল্য দিন';
                        return null;
                      },
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextFormField(
                      controller: _originalPriceController,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(
                        labelText: 'গায়ের দাম (৳)',
                        prefixIcon: Icon(Icons.price_change_outlined, color: AppTheme.textSecondary),
                      ),
                      validator: (val) {
                        if (val == null || val.trim().isEmpty) return null;
                        final parsed = double.tryParse(val.trim());
                        if (parsed == null || parsed < 0) return 'সঠিক সংখ্যা দিন';
                        return null;
                      },
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),

              // Rare Book Switch
              SwitchListTile(
                title: const Text(
                  'এটি কি দুর্লভ বা অ্যান্টিক বই?',
                  style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
                ),
                subtitle: const Text(
                  'দুর্লভ বইয়ের ক্ষেত্রে প্রচ্ছদ, বাঁধাই ও পাতার স্পষ্ট ছবি দিন।',
                  style: TextStyle(fontSize: 11),
                ),
                value: _isRare,
                activeThumbColor: AppTheme.accent,
                onChanged: _isSubmitting ? null : (val) => setState(() => _isRare = val),
              ),
              const SizedBox(height: 12),

              // 4-Slot Photo Picker (replaces Image URL field)
              _buildPhotoPickerSection(),
              const SizedBox(height: 16),

              // Description (required by CreateBookDto)
              TextFormField(
                controller: _descriptionController,
                maxLines: 3,
                decoration: const InputDecoration(
                  labelText: 'বিস্তারিত বিবরণ *',
                  hintText: 'বইয়ের ভেতরের কোনো দাগ, পাতা ছেঁড়া বা বিশেষ কোনো তথ্য থাকলে লিখুন...',
                ),
                validator: (val) =>
                    val == null || val.trim().isEmpty ? 'বইয়ের সংক্ষিপ্ত বিবরণ লিখুন' : null,
              ),
              const SizedBox(height: 24),

              // Upload Progress Indicator
              if (_isSubmitting && _uploadProgressText != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        _uploadProgressText!,
                        style: const TextStyle(fontSize: 13, color: AppTheme.primary),
                      ),
                    ],
                  ),
                ),

              // Submit Button (disabled until >= 3 photos selected & not submitting)
              ElevatedButton(
                onPressed: (_isSubmitting || !_hasMinimumPhotos) ? null : _handleSubmit,
                style: ElevatedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
                child: _isSubmitting
                    ? const SizedBox(
                        width: 24,
                        height: 24,
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                      )
                    : const Text('বিজ্ঞাপন প্রকাশ করুন', style: TextStyle(fontSize: 16)),
              ),
              const SizedBox(height: 32),
            ],
          ),
        ),
      ),
    );
  }
}
