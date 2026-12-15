import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/money.dart';
import '../providers.dart';
import '../widgets/common_widgets.dart';

class PaymentsScreen extends ConsumerWidget {
  const PaymentsScreen({super.key});

  Future<void> _refresh(WidgetRef ref) async {
    ref.invalidate(openDocumentsProvider);
    try {
      await ref.read(openDocumentsProvider.future);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final docs = ref.watch(openDocumentsProvider);
    return Scaffold(
      appBar: const ErpAppBar('Payments'),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
            child: Text(
              'Record a receipt against an open invoice. '
              'Tap a document to prefill the amount with its remaining balance.',
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
            ),
          ),
          Expanded(
            child: docs.when(
              loading: () =>
                  const LoadingView(message: 'Loading open documents…'),
              error: (e, _) => ErrorView(
                error: e,
                onRetry: () => ref.invalidate(openDocumentsProvider),
              ),
              data: (items) {
                if (items.isEmpty) {
                  return RefreshIndicator(
                    onRefresh: () => _refresh(ref),
                    child: ListView(
                      children: const [
                        SizedBox(height: 100),
                        EmptyView(
                          icon: Icons.account_balance_wallet_outlined,
                          title: 'No open documents',
                          message:
                              'There are no invoices with a remaining balance.',
                        ),
                      ],
                    ),
                  );
                }
                return RefreshIndicator(
                  onRefresh: () => _refresh(ref),
                  child: ListView.separated(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
                    itemCount: items.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 8),
                    itemBuilder: (context, index) {
                      final doc = items[index];
                      return Card(
                        child: ListTile(
                          leading: CircleAvatar(
                            child: const Icon(
                              Icons.account_balance_wallet_outlined,
                              size: 20,
                            ),
                          ),
                          title: Text(
                            doc.number.isNotEmpty
                                ? doc.number
                                : 'Open document',
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                          subtitle: Text(
                            '${doc.counterpartyName}\n'
                            'Total ${formatDecimalMoney(doc.total, currency: doc.currency)}',
                          ),
                          isThreeLine: true,
                          trailing: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              Text(
                                'Remaining',
                                style: Theme.of(context).textTheme.labelSmall,
                              ),
                              MoneyText(
                                doc.remaining,
                                currency: doc.currency,
                                style: const TextStyle(
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              const SizedBox(height: 2),
                              StatusChip(doc.status),
                            ],
                          ),
                          onTap: () =>
                              context.push('/payments/record/${doc.id}'),
                        ),
                      );
                    },
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
