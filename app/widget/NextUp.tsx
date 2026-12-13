// Android home screen widget: the next few documents that end, so renewals are
// seen without opening the app. Tapping it opens CareKagaz.
import { FlexWidget, TextWidget } from 'react-native-android-widget';

export type WidgetItem = { title: string; who: string; date: string };
export type WidgetData = { signedIn: boolean; items: WidgetItem[] };

const LIGHT = { bg: '#FFFFFF', text: '#1F2937', muted: '#5F6B73', brand: '#0F5446', gold: '#B8892B', danger: '#B42318', warn: '#A15C07', line: '#E6E8E2' } as const;
const DARK = { bg: '#1B1E1D', text: '#F1F2EE', muted: '#A9AFAB', brand: '#D9B45A', gold: '#D9B45A', danger: '#F38375', warn: '#F1A852', line: '#2A2F2D' } as const;
type Palette = typeof LIGHT | typeof DARK;

/** Whole days from today (phone's date) to an ISO date. */
function daysLeft(iso: string, now = new Date()): number {
  const d = new Date(`${iso}T00:00:00`);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((d.getTime() - today.getTime()) / 86_400_000);
}

function when(days: number): string {
  if (days < 0) return days === -1 ? 'Ended yesterday' : `Ended ${-days} days ago`;
  if (days === 0) return 'Ends today';
  if (days === 1) return 'Ends tomorrow';
  return `Ends in ${days} days`;
}

function Body({ data, p }: { data: WidgetData; p: Palette }) {
  const items = data.items
    .map((i) => ({ ...i, days: daysLeft(i.date) }))
    .filter((i) => i.days >= -30)
    .sort((a, b) => a.days - b.days)
    .slice(0, 3);
  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: 'carekagaz://reminders' }}
      style={{ height: 'match_parent', width: 'match_parent', backgroundColor: p.bg, borderRadius: 22, padding: 14, flexDirection: 'column' }}>
      <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', width: 'match_parent' }}>
        <TextWidget text="Care" style={{ fontSize: 15, fontWeight: 'bold', color: p.text }} />
        <TextWidget text="Kagaz" style={{ fontSize: 15, fontWeight: 'bold', color: p.gold }} />
        <TextWidget text="  ·  Coming up" style={{ fontSize: 13, color: p.muted }} />
      </FlexWidget>
      {!data.signedIn ? (
        <TextWidget text="Sign in to CareKagaz to see what ends soon." style={{ fontSize: 13, color: p.muted, marginTop: 10 }} />
      ) : items.length === 0 ? (
        <TextWidget text="Nothing ends in the next 3 months. All clear." style={{ fontSize: 13, color: p.muted, marginTop: 10 }} />
      ) : (
        <FlexWidget style={{ flexDirection: 'column', width: 'match_parent', marginTop: 6 }}>
          {items.map((i, n) => (
            <FlexWidget
              key={n}
              style={{ flexDirection: 'column', width: 'match_parent', paddingTop: 6, paddingBottom: 6, borderTopWidth: n ? 1 : 0, borderColor: p.line }}>
              <TextWidget text={i.title} maxLines={1} truncate="END" style={{ fontSize: 14, fontWeight: '600', color: p.text }} />
              <TextWidget
                text={`${when(i.days)}${i.who ? ` · ${i.who}` : ''}`}
                maxLines={1}
                style={{ fontSize: 12, color: i.days <= 7 ? p.danger : i.days <= 30 ? p.warn : p.muted }}
              />
            </FlexWidget>
          ))}
        </FlexWidget>
      )}
    </FlexWidget>
  );
}

export function nextUpWidget(data: WidgetData) {
  return { light: <Body data={data} p={LIGHT} />, dark: <Body data={data} p={DARK} /> };
}
