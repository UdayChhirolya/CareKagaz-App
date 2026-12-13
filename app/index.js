// App entry: expo-router, plus the Android home screen widget's background task.
import 'expo-router/entry';
import { Platform } from 'react-native';

if (Platform.OS === 'android') {
  const { registerWidgetTaskHandler } = require('react-native-android-widget');
  const { widgetTaskHandler } = require('./widget/handler');
  registerWidgetTaskHandler(widgetTaskHandler);
}
