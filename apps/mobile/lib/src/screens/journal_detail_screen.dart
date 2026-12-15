import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/money.dart';
import '../providers.dart';
import '../widgets/common_widgets.dart';

class JournalDetailScreen extends ConsumerWidget {
  final String journalId;

  const JournalDetailScreen({super.key, required this.journalId});

  Future<void> _refresh(WidgetRef ref) async {
    ref.invalidate(journalDetailProvider(journalId));
    try {
      await ref.read(journalDetailProvider(journalId).future);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detail = ref.watch(journalDetailProvider(journalId));
    return Scaffold(
      appBar: AppBar(title: const Text('Journal entry')),
      body: detail.when(
        loading: () => const LoadingView(message: 'Loading journal…'),
        error: (e, _) => ErrorView(
          error: e,
          onRetry: () => ref.invalidate(journalDetailProvider(journalId)),
        ),
        data: (j) {
          final currency = j.currency ??
              (j.lines.isNotEmpty ? j.lines.first.currency : null) ??
              'USD';
          return RefreshIndicator(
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
                                j.displayNumber,
                                style: Theme.of(context)
                                    .textTheme
                                    .titleLarge
                                    ?.copyWith(fontWeight: FontWeight.bold),
                              ),
                            ),
                            StatusChip(j.status),
                          ],
                        ),
                        const SizedBox(height: 12),
                        KeyValueRow('Posting date', fmtDate(j.postingDate)),
                        KeyValueRow('Memo', j.memo ?? '—'),
                        KeyValueRow(
                          'Source',
                          [
                            if (j.sourceModule != null) j.sourceModule!,
                            if (j.sourceType != null) j.sourceType!,
                          ].join(' · '),
                        ),
                        KeyValueRow(
                          j.isBalanced ? 'Balanced' : 'Out of balance',
                          'Dr ${formatMinorMoney(j.totalDebitMinor.toString(), currency: currency)}'
                          ' · '
                          'Cr ${formatMinorMoney(j.totalCreditMinor.toString(), currency: currency)}',
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 20),
                Text('Lines', style: Theme.of(context).textTheme.titleLarge),
                const SizedBox(height: 8),
                Text(
                  'Amounts are integer minor units from the API, '
                  'shown with the currency exponent ($currency).',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: Theme.of(context).colorScheme.onSurfaceVariant,
                      ),
                ),
                const SizedBox(height: 8),
                if (j.lines.isEmpty)
                  const Card(
                    child: Padding(
                      padding: EdgeInsets.all(24),
                      child: Text('This journal has no lines.'),
                    ),
                  )
                else
                  for (final line in j.lines) ...[
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              line.description.isNotEmpty
                                  ? line.description
                                  : 'Journal line',
                              style:
                                  const TextStyle(fontWeight: FontWeight.bold),
                            ),
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                Expanded(child: Text('Debit')),
                                MinorMoneyText(
                                  line.debitMinor,
                                  currency: line.currency ?? currency,
                                ),
                              ],
                            ),
                            Row(
                              children: [
                                Expanded(child: Text('Credit')),
                                MinorMoneyText(
                                  line.creditMinor,
                                  currency: line.currency ?? currency,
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
          );
        },
      ),
    );
  }
}
