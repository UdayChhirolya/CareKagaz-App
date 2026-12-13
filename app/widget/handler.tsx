// Runs in the background when Android asks the widget to draw itself.
import type { WidgetTaskHandlerProps } from 'react-native-android-widget';

import { nextUpWidget } from './NextUp';
import { readWidgetData } from './store';

export async function widgetTaskHandler({ widgetAction, renderWidget }: WidgetTaskHandlerProps) {
  if (widgetAction === 'WIDGET_DELETED') return;
  renderWidget(nextUpWidget(await readWidgetData()));
}
