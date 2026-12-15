import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/models.dart';
import '../providers.dart';
import '../widgets/common_widgets.dart';

class NotificationsScreen extends ConsumerWidget {
  const NotificationsScreen({super.key});

  Future<void> _refresh(WidgetRef ref) async {
    ref.invalidate(notificationsProvider);
    try {
      await ref.read(notificationsProvider.future);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final notifications = ref.watch(notificationsProvider);
    return Scaffold(
      appBar: const ErpAppBar('Notifications'),
      body: notifications.when(
        loading: () => const LoadingView(message: 'Loading notifications…'),
        error: (e, _) => ErrorView(
          error: e,
          onRetry: () => ref.invalidate(notificationsProvider),
        ),
        data: (items) {
          if (items.isEmpty) {
            return RefreshIndicator(
              onRefresh: () => _refresh(ref),
              child: ListView(
                children: const [
                  SizedBox(height: 120),
                  EmptyView(
                    icon: Icons.notifications_none_outlined,
                    title: 'No notifications',
                    message: 'You are all caught up.',
                  ),
                ],
              ),
            );
          }
          final unread = items.where((n) => n.isUnread).length;
          return RefreshIndicator(
            onRefresh: () => _refresh(ref),
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
              children: [
                if (unread > 0)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: Text(
                      '$unread unread',
                      style: Theme.of(context).textTheme.labelLarge?.copyWith(
                            color: Theme.of(context).colorScheme.primary,
                          ),
                    ),
                  ),
                for (final item in items) ...[
                  _NotificationTile(item),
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

class _NotificationTile extends StatelessWidget {
  final AppNotification item;

  const _NotificationTile(this.item);

  IconData get _icon {
    final t = item.type.toLowerCase();
    if (t.contains('receipt') || t.contains('payment')) {
      return Icons.payments_outlined;
    }
    if (t.contains('invoice')) return Icons.receipt_long_outlined;
    if (t.contains('journal')) return Icons.book_outlined;
    return Icons.notifications_outlined;
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      color: item.isUnread ? scheme.primaryContainer : null,
      child: ListTile(
        leading: Stack(
          children: [
            CircleAvatar(
              backgroundColor: item.isUnread
                  ? scheme.primary
                  : scheme.surfaceContainerHighest,
              foregroundColor:
                  item.isUnread ? scheme.onPrimary : scheme.onSurfaceVariant,
              child: Icon(_icon, size: 20),
            ),
            if (item.isUnread)
              Positioned(
                right: 0,
                top: 0,
                child: Container(
                  width: 10,
                  height: 10,
                  decoration: BoxDecoration(
                    color: scheme.error,
                    shape: BoxShape.circle,
                    border: Border.all(color: scheme.surface, width: 1.5),
                  ),
                ),
              ),
          ],
        ),
        title: Text(
          item.title,
          style: item.isUnread
              ? const TextStyle(fontWeight: FontWeight.bold)
              : null,
        ),
        subtitle: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (item.body.isNotEmpty) Text(item.body),
            const SizedBox(height: 4),
            Text(
              fmtDateTime(item.createdAt),
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
            ),
          ],
        ),
        isThreeLine: item.body.length > 40,
      ),
    );
  }
}
