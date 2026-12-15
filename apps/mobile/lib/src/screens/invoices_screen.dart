import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/money.dart';
import '../providers.dart';
import '../widgets/common_widgets.dart';

class InvoicesScreen extends ConsumerWidget {
  const InvoicesScreen({super.key});

  Future<void> _refresh(WidgetRef ref) async {
    ref.invalidate(invoicesProvider);
    try {
      await ref.read(invoicesProvider.future);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final invoices = ref.watch(invoicesProvider);
    return Scaffold(
      appBar: const ErpAppBar('Invoices'),
      floatingActionButton: FloatingActionButton.extended(
        key: const ValueKey('new-invoice-button'),
        onPressed: () => context.push('/invoices/new'),
        icon: const Icon(Icons.add),
        label: const Text('New invoice'),
      ),
      body: invoices.when(
        loading: () => const LoadingView(message: 'Loading invoices…'),
        error: (e, _) => ErrorView(
          error: e,
          onRetry: () => ref.invalidate(invoicesProvider),
        ),
        data: (items) {
          if (items.isEmpty) {
            return RefreshIndicator(
              onRefresh: () => _refresh(ref),
              child: ListView(
                children: const [
                  SizedBox(height: 120),
                  EmptyView(
                    icon: Icons.receipt_long_outlined,
                    title: 'No invoices yet',
                    message: 'Tap “New invoice” to create the first one.',
                  ),
                ],
              ),
            );
          }
          return RefreshIndicator(
            onRefresh: () => _refresh(ref),
            child: ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
              itemCount: items.length,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (context, index) {
                final inv = items[index];
                return Card(
                  child: ListTile(
                    leading: CircleAvatar(
                      child: const Icon(Icons.receipt_long_outlined, size: 20),
                    ),
                    title: Text(
                      inv.number.isNotEmpty ? inv.number : 'Invoice',
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                    subtitle: Text(
                      '${inv.customerName}\n'
                      'Net ${formatDecimalMoney(inv.netTotal)} · Tax ${formatDecimalMoney(inv.taxTotal)}',
                    ),
                    isThreeLine: true,
                    trailing: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        MoneyText(
                          inv.total,
                          currency: inv.currency,
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                        const SizedBox(height: 4),
                        StatusChip(inv.status),
                      ],
                    ),
                    onTap: () => context.push('/invoices/${inv.id}'),
                  ),
                );
              },
            ),
          );
        },
      ),
    );
  }
}
