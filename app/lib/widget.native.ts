// Keep the Android home screen widget in step with your own documents.
import { Platform } from 'react-native';

import { nextUpWidget, type WidgetItem } from '@/widget/NextUp';
import { writeWidgetData } from '@/widget/store';
import type { DocumentSummary, Member } from './api';

/** docs null = signed out: the widget then shows no titles at all. */
export async function updateWidget(docs: DocumentSummary[] | null, members: Member[]): Promise<void> {
  if (Platform.OS !== 'android') return;
  const items: WidgetItem[] = (docs ?? [])
    .filter((d) => d.expiry_date && !d.deleted_at)
    .map((d) => {
      const m = members.find((x) => x.id === d.member_id);
      return { title: d.title, who: !m || m.relation === 'self' ? '' : m.name.split(' ')[0], date: d.expiry_date!.slice(0, 10) };
    });
  const data = { signedIn: docs !== null, items };
  try {
    await writeWidgetData(data);
    const { requestWidgetUpdate } = await import('react-native-android-widget');
    await requestWidgetUpdate({ widgetName: 'NextUp', renderWidget: () => nextUpWidget(data), widgetNotFound: () => {} });
  } catch {
    // an older app build without the widget: nothing to update
  }
}
