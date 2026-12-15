import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/models.dart';
import '../providers.dart';
import '../widgets/common_widgets.dart';

class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key});

  Future<void> _refresh(WidgetRef ref) async {
    ref.invalidate(trialBalanceProvider);
    ref.invalidate(notificationsProvider);
    try {
      await ref.read(trialBalanceProvider.future);
    } catch (_) {}
    try {
      await ref.read(notificationsProvider.future);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final trial = ref.watch(trialBalanceProvider);
    final notifications = ref.watch(notificationsProvider);
    final session = ref.watch(authNotifierProvider).valueOrNull;

    return Scaffold(
      appBar: const ErpAppBar('Dashboard'),
      body: RefreshIndicator(
        onRefresh: () => _refresh(ref),
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
          children: [
            if (session != null && session.email.isNotEmpty) ...[
              Text(
                session.name.isNotEmpty
                    ? 'Welcome, ${session.name}'
                    : session.email,
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 4),
              Text(
                session.email,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
              ),
              const SizedBox(height: 16),
            ],
            Row(
              children: [
                Expanded(
                  child: Text(
                    'Trial balance',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
                TextButton(
                  onPressed: () => _refresh(ref),
                  child: const Text('Refresh'),
                ),
              ],
            ),
            const SizedBox(height: 8),
            trial.when(
              loading: () => const Padding(
                padding: EdgeInsets.symmetric(vertical: 32),
                child: LoadingView(message: 'Loading trial balance…'),
              ),
              error: (e, _) => ErrorView(
                error: e,
                onRetry: () => ref.invalidate(trialBalanceProvider),
              ),
              data: (tb) => _TrialBalanceSection(tb),
            ),
            const SizedBox(height: 24),
            Row(
              children: [
                Expanded(
                  child: Text(
                    'Notifications',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
                TextButton(
                  onPressed: () => context.go('/notifications'),
                  child: const Text('View all'),
                ),
              ],
            ),
            const SizedBox(height: 8),
            notifications.when(
              loading: () => const Padding(
                padding: EdgeInsets.symmetric(vertical: 24),
                child: LoadingView(),
              ),
              error: (e, _) => ErrorView(
                error: e,
                onRetry: () => ref.invalidate(notificationsProvider),
              ),
              data: (items) => _NotificationsPreview(items),
            ),
          ],
        ),
      ),
    );
  }
}

class _TrialBalanceSection extends StatelessWidget {
  final TrialBalance trialBalance;

  const _TrialBalanceSection(this.trialBalance);

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final tb = trialBalance;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: _SummaryCard(
                label: 'Total debits',
                value: tb.totalDebit,
                currency: tb.currency,
                icon: Icons.arrow_downward,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _SummaryCard(
                label: 'Total credits',
                value: tb.totalCredit,
                currency: tb.currency,
                icon: Icons.arrow_upward,
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Card(
          color:
              tb.isBalanced ? scheme.primaryContainer : scheme.errorContainer,
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                Icon(
                  tb.isBalanced
                      ? Icons.check_circle_outline
                      : Icons.warning_amber_outlined,
                  color: tb.isBalanced
                      ? scheme.onPrimaryContainer
                      : scheme.onErrorContainer,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    tb.isBalanced
                        ? 'Balanced as of ${fmtDate(tb.asOf)}'
                        : 'Out of balance as of ${fmtDate(tb.asOf)}',
                    style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          color: tb.isBalanced
                              ? scheme.onPrimaryContainer
                              : scheme.onErrorContainer,
                        ),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        if (tb.rows.isEmpty)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(24),
              child:
                  Text('No balances yet. Post a journal to see amounts here.'),
            ),
          )
        else
          Card(
            child: Column(
              children: [
                for (var i = 0; i < tb.rows.length; i++) ...[
                  if (i > 0) const Divider(height: 1),
                  ListTile(
                    title: Text(
                      '${tb.rows[i].accountCode}  ${tb.rows[i].accountName}',
                    ),
                    trailing: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        MoneyText(
                          tb.rows[i].debit,
                          currency: tb.currency,
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                        MoneyText(
                          tb.rows[i].credit,
                          currency: tb.currency,
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
      ],
    );
  }
}

class _SummaryCard extends StatelessWidget {
  final String label;
  final String value;
  final String currency;
  final IconData icon;

  const _SummaryCard({
    required this.label,
    required this.value,
    required this.currency,
    required this.icon,
  });

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(icon,
                    size: 18, color: Theme.of(context).colorScheme.primary),
                const SizedBox(width: 6),
                Text(
                  label,
                  style: Theme.of(context).textTheme.labelLarge,
                ),
              ],
            ),
            const SizedBox(height: 8),
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: MoneyText(
                value,
                currency: currency,
                style: Theme.of(context)
                    .textTheme
                    .titleLarge
                    ?.copyWith(fontWeight: FontWeight.bold),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _NotificationsPreview extends StatelessWidget {
  final List<AppNotification> items;

  const _NotificationsPreview(this.items);

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) {
      return const Card(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text('No notifications yet.'),
        ),
      );
    }
    final preview = items.take(5).toList();
    return Card(
      child: Column(
        children: [
          for (var i = 0; i < preview.length; i++) ...[
            if (i > 0) const Divider(height: 1),
            ListTile(
              leading: Icon(
                preview[i].isUnread
                    ? Icons.mark_email_unread_outlined
                    : Icons.mark_email_read_outlined,
                color: preview[i].isUnread
                    ? Theme.of(context).colorScheme.primary
                    : null,
              ),
              title: Text(
                preview[i].title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: preview[i].isUnread
                    ? const TextStyle(fontWeight: FontWeight.bold)
                    : null,
              ),
              subtitle: Text(
                preview[i].body,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
              ),
              trailing: Text(fmtDate(preview[i].createdAt)),
              onTap: () => context.go('/notifications'),
            ),
          ],
        ],
      ),
    );
  }
}
