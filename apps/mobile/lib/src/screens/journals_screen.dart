import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../providers.dart';
import '../widgets/common_widgets.dart';

class JournalsScreen extends ConsumerWidget {
  const JournalsScreen({super.key});

  Future<void> _refresh(WidgetRef ref) async {
    ref.invalidate(journalsProvider);
    try {
      await ref.read(journalsProvider.future);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final journals = ref.watch(journalsProvider);
    return Scaffold(
      appBar: const ErpAppBar('Journals'),
      body: journals.when(
        loading: () => const LoadingView(message: 'Loading journals…'),
        error: (e, _) => ErrorView(
          error: e,
          onRetry: () => ref.invalidate(journalsProvider),
        ),
        data: (items) {
          if (items.isEmpty) {
            return RefreshIndicator(
              onRefresh: () => _refresh(ref),
              child: ListView(
                children: const [
                  SizedBox(height: 120),
                  EmptyView(
                    icon: Icons.book_outlined,
                    title: 'No journal entries',
                    message: 'Posted journals will appear here (read-only).',
                  ),
                ],
              ),
            );
          }
          return RefreshIndicator(
            onRefresh: () => _refresh(ref),
            child: ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
              itemCount: items.length,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (context, index) {
                final j = items[index];
                final source = [
                  if (j.sourceModule != null) j.sourceModule!,
                  if (j.sourceType != null) j.sourceType!,
                ].join(' · ');
                return Card(
                  child: ListTile(
                    leading: CircleAvatar(
                      child: const Icon(Icons.book_outlined, size: 20),
                    ),
                    title: Text(
                      j.displayNumber,
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                    subtitle: Text(
                      [
                        fmtDate(j.postingDate),
                        if (source.isNotEmpty) source,
                        if (j.memo != null && j.memo!.isNotEmpty) j.memo!,
                      ].join('\n'),
                    ),
                    isThreeLine: true,
                    trailing: StatusChip(j.status),
                    onTap: () => context.push('/journals/${j.id}'),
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
