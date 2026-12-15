import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/api_exception.dart';
import '../core/money.dart';
import '../providers.dart';
import '../widgets/common_widgets.dart';

const List<String> _currencies = [
  'USD',
  'EUR',
  'GBP',
  'CHF',
  'JPY',
  'KWD',
];

class _LineControllers {
  final description = TextEditingController();
  final quantity = TextEditingController(text: '1');
  final unitPrice = TextEditingController();
  final accountCode = TextEditingController(text: '4000');
  final taxRatePercent = TextEditingController();

  void dispose() {
    description.dispose();
    quantity.dispose();
    unitPrice.dispose();
    accountCode.dispose();
    taxRatePercent.dispose();
  }
}

class CreateInvoiceScreen extends ConsumerStatefulWidget {
  const CreateInvoiceScreen({super.key});

  @override
  ConsumerState<CreateInvoiceScreen> createState() =>
      _CreateInvoiceScreenState();
}

class _CreateInvoiceScreenState extends ConsumerState<CreateInvoiceScreen> {
  final _formKey = GlobalKey<FormState>();
  final _customerController = TextEditingController();
  String _currency = 'USD';
  final List<_LineControllers> _lines = [_LineControllers()];
  bool _submitting = false;
  String? _error;

  /// Generated once per form instance; reused across retries so the
  /// server can deduplicate a resubmitted invoice.
  late final String _idempotencyKey = newIdempotencyKey();

  @override
  void dispose() {
    _customerController.dispose();
    for (final line in _lines) {
      line.dispose();
    }
    super.dispose();
  }

  void _addLine() {
    setState(() => _lines.add(_LineControllers()));
  }

  void _removeLine(int index) {
    if (_lines.length <= 1) return;
    setState(() {
      _lines[index].dispose();
      _lines.removeAt(index);
    });
  }

  String? _decimalValidator(String? v, String label) {
    final value = v?.trim() ?? '';
    if (value.isEmpty) return 'Enter $label';
    if (!RegExp(r'^\d+(\.\d+)?$').hasMatch(value)) {
      return 'Enter a non-negative amount (e.g. 12.99)';
    }
    return null;
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    final payloadLines = <Map<String, dynamic>>[];
    for (final line in _lines) {
      final tax = line.taxRatePercent.text.trim();
      payloadLines.add({
        'description': line.description.text.trim(),
        'quantity': line.quantity.text.trim(),
        'unitPrice': line.unitPrice.text.trim(),
        'accountCode': line.accountCode.text.trim(),
        if (tax.isNotEmpty) 'taxRatePercent': tax,
      });
    }
    final payload = <String, dynamic>{
      'customerName': _customerController.text.trim(),
      'currency': _currency,
      'lines': payloadLines,
    };

    setState(() {
      _submitting = true;
      _error = null;
    });
    FocusScope.of(context).unfocus();
    try {
      final created = await ref.read(erpRepositoryProvider).createInvoice(
            payload,
            idempotencyKey: _idempotencyKey,
          );
      ref.invalidate(invoicesProvider);
      if (!mounted) return;
      context.go('/invoices/${created.id}');
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.message);
    } catch (e) {
      if (!mounted) return;
      setState(
          () => _error = 'Could not create the invoice. Please try again.');
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('New invoice')),
      body: Form(
        key: _formKey,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
          children: [
            if (_error != null) ...[
              ErrorBanner(_error!),
              const SizedBox(height: 16),
            ],
            TextFormField(
              key: const ValueKey('customer-field'),
              controller: _customerController,
              decoration: const InputDecoration(
                labelText: 'Customer name',
                prefixIcon: Icon(Icons.person_outline),
              ),
              validator: (v) => (v == null || v.trim().isEmpty)
                  ? 'Enter the customer name'
                  : null,
            ),
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
              key: const ValueKey('currency-field'),
              initialValue: _currency,
              decoration: const InputDecoration(
                labelText: 'Currency',
                prefixIcon: Icon(Icons.payments_outlined),
              ),
              items: [
                for (final c in _currencies)
                  DropdownMenuItem(value: c, child: Text(c)),
              ],
              onChanged: (v) {
                if (v != null) setState(() => _currency = v);
              },
            ),
            const SizedBox(height: 24),
            Text('Lines', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 8),
            for (var i = 0; i < _lines.length; i++)
              _buildLineCard(i, _lines[i]),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              key: const ValueKey('add-line-button'),
              onPressed: _submitting ? null : _addLine,
              icon: const Icon(Icons.add),
              label: const Text('Add line'),
            ),
            const SizedBox(height: 24),
            FilledButton(
              key: const ValueKey('create-invoice-button'),
              onPressed: _submitting ? null : _submit,
              child: _submitting
                  ? const SizedBox(
                      height: 20,
                      width: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Text('Create invoice'),
            ),
            const SizedBox(height: 12),
            Text(
              'Money values are sent as decimal strings; tax % is optional per line.',
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildLineCard(int index, _LineControllers line) {
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    'Line ${index + 1}',
                    style: Theme.of(context).textTheme.titleSmall,
                  ),
                ),
                if (_lines.length > 1)
                  IconButton(
                    key: ValueKey('remove-line-$index'),
                    icon: const Icon(Icons.delete_outline),
                    tooltip: 'Remove line',
                    onPressed: _submitting ? null : () => _removeLine(index),
                  ),
              ],
            ),
            TextFormField(
              key: ValueKey('line-$index-description'),
              controller: line.description,
              decoration: const InputDecoration(labelText: 'Description'),
              validator: (v) => (v == null || v.trim().isEmpty)
                  ? 'Enter a description'
                  : null,
            ),
            const SizedBox(height: 12),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: TextFormField(
                    key: ValueKey('line-$index-quantity'),
                    controller: line.quantity,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration: const InputDecoration(labelText: 'Quantity'),
                    validator: (v) => _decimalValidator(v, 'quantity'),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextFormField(
                    key: ValueKey('line-$index-unit-price'),
                    controller: line.unitPrice,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration: const InputDecoration(labelText: 'Unit price'),
                    validator: (v) => _decimalValidator(v, 'unit price'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: TextFormField(
                    key: ValueKey('line-$index-account-code'),
                    controller: line.accountCode,
                    decoration:
                        const InputDecoration(labelText: 'Account code'),
                    validator: (v) => (v == null || v.trim().isEmpty)
                        ? 'Enter an account code'
                        : null,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextFormField(
                    key: ValueKey('line-$index-tax'),
                    controller: line.taxRatePercent,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration:
                        const InputDecoration(labelText: 'Tax % (optional)'),
                    validator: (v) {
                      final value = v?.trim() ?? '';
                      if (value.isEmpty) return null;
                      if (!RegExp(r'^\d+(\.\d{1,4})?$').hasMatch(value)) {
                        return 'Enter a tax rate (e.g. 10)';
                      }
                      if (!isDecimalMoneyString(value)) {
                        return 'Enter a tax rate (e.g. 10)';
                      }
                      return null;
                    },
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
