// What the widget shows, kept on the phone so it can redraw without the app.
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { WidgetData } from './NextUp';

const KEY = 'carekagaz.widget';

export async function readWidgetData(): Promise<WidgetData> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as WidgetData) : { signedIn: false, items: [] };
  } catch {
    return { signedIn: false, items: [] };
  }
}

export async function writeWidgetData(data: WidgetData) {
  await AsyncStorage.setItem(KEY, JSON.stringify(data));
}
