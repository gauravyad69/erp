import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/api_exception.dart';
import '../core/money.dart';
import '../models/models.dart';
import '../providers.dart';
import '../widgets/common_widgets.dart';

class RecordReceiptScreen extends ConsumerStatefulWidget {
  final String documentId;

  const RecordReceiptScreen({super.key, required this.documentId});

  @override
  ConsumerState<RecordReceiptScreen> createState() =>
      _RecordReceiptScreenState();
}

class _RecordReceiptScreenState extends ConsumerState<RecordReceiptScreen> {
  final _formKey = GlobalKey<FormState>();
  final _amountController = TextEditingController();
  final _accountCodeController = TextEditingController(text: '1010');
  bool _submitting = false;
  String? _error;
  String? _prefilledFor;

  /// Generated once per form instance; reused across retries.
  late final String _idempotencyKey = newIdempotencyKey();

  @override
  void dispose() {
    _amountController.dispose();
    _accountCodeController.dispose();
    super.dispose();
  }

  OpenDocument? _find(List<OpenDocument> docs) {
    for (final d in docs) {
      if (d.id == widget.documentId) return d;
    }
    return null;
  }

  void _prefill(OpenDocument doc) {
    if (_prefilledFor == doc.id) return;
    _prefilledFor = doc.id;
    _amountController.text = doc.remaining;
  }

  String? _amountValidator(String? v, OpenDocument doc) {
    final value = v?.trim() ?? '';
    if (value.isEmpty) return 'Enter the amount received';
    if (!isDecimalMoneyString(value)) {
      return 'Enter an amount (e.g. 100.00)';
    }
    final exp = exponentForCurrency(doc.currency);
    final amountMinor = decimalToMinorBigInt(value, exponent: exp);
    final remainingMinor = decimalToMinorBigInt(doc.remaining, exponent: exp);
    if (amountMinor == null || amountMinor <= BigInt.zero) {
      return 'Amount must be greater than zero';
    }
    if (remainingMinor != null && amountMinor > remainingMinor) {
      return 'Amount exceeds the remaining balance of '
          '${formatDecimalMoney(doc.remaining, currency: doc.currency)}';
    }
    return null;
  }

  Future<void> _submit(OpenDocument doc) async {
    if (!_formKey.currentState!.validate()) return;
    final amount = _amountController.text.trim();
    final payload = <String, dynamic>{
      'direction': 'receipt',
      'amount': amount,
      'currency': doc.currency,
      'accountCode': _accountCodeController.text.trim(),
      'allocations': [
        {'invoiceId': doc.id, 'amount': amount},
      ],
    };
    setState(() {
      _submitting = true;
      _error = null;
    });
    FocusScope.of(context).unfocus();
    try {
      await ref.read(erpRepositoryProvider).createPayment(
            payload,
            idempotencyKey: _idempotencyKey,
          );
      ref.invalidate(openDocumentsProvider);
      ref.invalidate(invoicesProvider);
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: const Text('Receipt recorded'),
          content: Text(
            'Received ${formatDecimalMoney(amount, currency: doc.currency)} '
            'for ${doc.number}.',
          ),
          actions: [
            FilledButton(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: const Text('Done'),
            ),
          ],
        ),
      );
      if (!mounted) return;
      context.go('/payments');
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.message);
    } catch (e) {
      if (!mounted) return;
      setState(
          () => _error = 'Could not record the receipt. Please try again.');
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final docs = ref.watch(openDocumentsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Record receipt')),
      body: docs.when(
        loading: () => const LoadingView(message: 'Loading open document…'),
        error: (e, _) => ErrorView(
          error: e,
          onRetry: () => ref.invalidate(openDocumentsProvider),
        ),
        data: (items) {
          final doc = _find(items);
          if (doc == null) {
            return EmptyView(
              icon: Icons.search_off_outlined,
              title: 'Document not found',
              message: 'This document is no longer open. Pull to refresh.',
            );
          }
          _prefill(doc);
          return Form(
            key: _formKey,
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
              children: [
                if (_error != null) ...[
                  ErrorBanner(_error!),
                  const SizedBox(height: 16),
                ],
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          doc.number.isNotEmpty ? doc.number : 'Open document',
                          style: Theme.of(context)
                              .textTheme
                              .titleMedium
                              ?.copyWith(fontWeight: FontWeight.bold),
                        ),
                        const SizedBox(height: 8),
                        KeyValueRow('Customer', doc.counterpartyName),
                        KeyValueRow('Status', doc.status),
                        KeyValueRow(
                          'Total',
                          formatDecimalMoney(doc.total, currency: doc.currency),
                        ),
                        KeyValueRow(
                          'Remaining',
                          formatDecimalMoney(doc.remaining,
                              currency: doc.currency),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                TextFormField(
                  key: const ValueKey('receipt-amount-field'),
                  controller: _amountController,
                  keyboardType:
                      const TextInputType.numberWithOptions(decimal: true),
                  decoration: InputDecoration(
                    labelText: 'Amount received',
                    prefixIcon: const Icon(Icons.payments_outlined),
                    suffixText: doc.currency,
                  ),
                  validator: (v) => _amountValidator(v, doc),
                ),
                const SizedBox(height: 16),
                TextFormField(
                  key: const ValueKey('receipt-account-field'),
                  controller: _accountCodeController,
                  decoration: const InputDecoration(
                    labelText: 'Cash/bank account code',
                    prefixIcon: Icon(Icons.account_balance_outlined),
                  ),
                  validator: (v) => (v == null || v.trim().isEmpty)
                      ? 'Enter an account code'
                      : null,
                ),
                const SizedBox(height: 24),
                FilledButton(
                  key: const ValueKey('record-receipt-button'),
                  onPressed: _submitting ? null : () => _submit(doc),
                  child: _submitting
                      ? const SizedBox(
                          height: 20,
                          width: 20,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Text('Record receipt'),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}
