import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/money.dart';
import '../providers.dart';
import '../widgets/common_widgets.dart';

class InvoiceDetailScreen extends ConsumerWidget {
  final String invoiceId;

  const InvoiceDetailScreen({super.key, required this.invoiceId});

  Future<void> _refresh(WidgetRef ref) async {
    ref.invalidate(invoiceDetailProvider(invoiceId));
    try {
      await ref.read(invoiceDetailProvider(invoiceId).future);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detail = ref.watch(invoiceDetailProvider(invoiceId));
    return Scaffold(
      appBar: AppBar(title: const Text('Invoice')),
      body: detail.when(
        loading: () => const LoadingView(message: 'Loading invoice…'),
        error: (e, _) => ErrorView(
          error: e,
          onRetry: () => ref.invalidate(invoiceDetailProvider(invoiceId)),
        ),
        data: (inv) => RefreshIndicator(
          onRefresh: () => _refresh(ref),
          child: ListView(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
            children: [
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              inv.number.isNotEmpty ? inv.number : 'Invoice',
                              style: Theme.of(context)
                                  .textTheme
                                  .titleLarge
                                  ?.copyWith(fontWeight: FontWeight.bold),
                            ),
                          ),
                          StatusChip(inv.status),
                        ],
                      ),
                      const SizedBox(height: 12),
                      KeyValueRow('Customer', inv.customerName),
                      KeyValueRow('Currency', inv.currency),
                      if (inv.postingDate != null)
                        KeyValueRow('Posting date', fmtDate(inv.postingDate)),
                      if (inv.dueDate != null)
                        KeyValueRow('Due date', fmtDate(inv.dueDate)),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    children: [
                      _TotalRow(
                        label: 'Net total',
                        value: inv.netTotal,
                        currency: inv.currency,
                      ),
                      _TotalRow(
                        label: 'Tax total',
                        value: inv.taxTotal,
                        currency: inv.currency,
                      ),
                      const Divider(),
                      _TotalRow(
                        label: 'Total',
                        value: inv.total,
                        currency: inv.currency,
                        bold: true,
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 20),
              Text(
                'Lines',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 8),
              if (inv.lines.isEmpty)
                const Card(
                  child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Text('This invoice has no lines.'),
                  ),
                )
              else
                for (final line in inv.lines) ...[
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            line.description.isNotEmpty
                                ? line.description
                                : 'Line item',
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                          const SizedBox(height: 8),
                          Text(
                            '${line.quantity} × '
                            '${formatDecimalMoney(line.unitPrice, currency: inv.currency)}',
                          ),
                          if (line.hasTax) ...[
                            const SizedBox(height: 4),
                            Text(
                              'Tax ${line.taxRatePercent}% · '
                              '${formatDecimalMoney(line.taxAmount, currency: inv.currency)}',
                            ),
                          ],
                          const SizedBox(height: 4),
                          Row(
                            children: [
                              const Text('Line total: '),
                              MoneyText(
                                line.lineTotal.isNotEmpty
                                    ? line.lineTotal
                                    : '0',
                                currency: inv.currency,
                                style: const TextStyle(
                                    fontWeight: FontWeight.bold),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 8),
                ],
            ],
          ),
        ),
      ),
    );
  }
}

class _TotalRow extends StatelessWidget {
  final String label;
  final String value;
  final String currency;
  final bool bold;

  const _TotalRow({
    required this.label,
    required this.value,
    required this.currency,
    this.bold = false,
  });

  @override
  Widget build(BuildContext context) {
    final style = bold
        ? Theme.of(context)
            .textTheme
            .titleMedium
            ?.copyWith(fontWeight: FontWeight.bold)
        : Theme.of(context).textTheme.bodyLarge;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(child: Text(label, style: style)),
          MoneyText(value, currency: currency, style: style),
        ],
      ),
    );
  }
}
