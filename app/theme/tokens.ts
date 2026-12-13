// CareKagaz design tokens. Components never use raw hex values, only these.
// World: the logo. Warm ivory ground, white cards on soft shadows, deep
// emerald for actions, champagne gold for what is special (the Add button,
// pinned). Dark mode is neutral graphite with gold accents, never green on
// black. Amber/red appear only when a date is near/past.

export const palette = {
  light: {
    bg: '#FAFAF7',
    surface: '#FFFFFF',
    inset: '#F2F3EF', // inputs, quiet fills
    insetPressed: '#E8EAE4',
    border: '#E6E8E2',
    text: '#1F2937',
    textMuted: '#5F6B73',
    textFaint: '#8C969C',

    primary: '#0F5446',
    primaryPressed: '#0B4338',
    onPrimary: '#FFFFFF',
    primarySoft: '#E8F5F2',
    onPrimarySoft: '#0F5446',

    gold: '#B8892B',
    goldSoft: '#FBF3DE',
    accent: '#D4AF37',
    onAccent: '#1F2937',

    heroFrom: '#16684F',
    heroTo: '#0A3A30',
    heroText: '#FFFFFF',
    heroMuted: 'rgba(255,255,255,0.78)',
    heroLine: 'rgba(255,255,255,0.16)',

    warning: '#A15C07',
    warningSoft: '#FCF1DE',
    danger: '#B42318',
    dangerSoft: '#FCEBE8',
    success: '#16774A',
    successSoft: '#E6F4EC',

    scrim: 'rgba(20,24,22,0.45)',
    shadow: '#1F2937',
  },
  dark: {
    bg: '#121413',
    surface: '#1B1E1D',
    inset: '#232726',
    insetPressed: '#2C3130',
    border: '#2A2F2D',
    text: '#F1F2EE',
    textMuted: '#A9AFAB',
    textFaint: '#7D8480',

    primary: '#D9B45A',
    primaryPressed: '#C6A04A',
    onPrimary: '#1A1608',
    primarySoft: '#2A2618',
    onPrimarySoft: '#E9CD87',

    gold: '#D9B45A',
    goldSoft: '#2A2618',
    accent: '#D9B45A',
    onAccent: '#1A1608',

    heroFrom: '#1B5A49',
    heroTo: '#0F2E27',
    heroText: '#F4F5F1',
    heroMuted: 'rgba(244,245,241,0.76)',
    heroLine: 'rgba(255,255,255,0.12)',

    warning: '#F1A852',
    warningSoft: '#33260F',
    danger: '#F38375',
    dangerSoft: '#3A1B1A',
    success: '#62CB91',
    successSoft: '#13301F',

    scrim: 'rgba(0,0,0,0.6)',
    shadow: '#000000',
  },
} as const;

export type Colors = { [K in keyof typeof palette.light]: string };

export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32, huge: 48 } as const;

export const radius = { sm: 8, md: 14, lg: 20, xl: 26, pill: 999 } as const;

export const font = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  // Headings are Inter too: cleaner and more professional than a serif.
  serif: 'Inter_700Bold',
  serifBold: 'Inter_700Bold',
} as const;

// One family, Inter, throughout. Body stays 16 so parents can read it.
export const type = {
  display: { fontFamily: font.bold, fontSize: 28, lineHeight: 34, letterSpacing: -0.6 },
  title: { fontFamily: font.bold, fontSize: 21, lineHeight: 27, letterSpacing: -0.3 },
  heading: { fontFamily: font.semibold, fontSize: 17, lineHeight: 23, letterSpacing: -0.15 },
  body: { fontFamily: font.regular, fontSize: 16, lineHeight: 23 },
  bodyStrong: { fontFamily: font.medium, fontSize: 16, lineHeight: 23 },
  label: { fontFamily: font.medium, fontSize: 14, lineHeight: 19 },
  caption: { fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  section: { fontFamily: font.semibold, fontSize: 12, lineHeight: 16, letterSpacing: 0.9, textTransform: 'uppercase' as const },
} as const;

export const minTouch = 48;

// Muted initials backgrounds for family members, picked by a stable hash.
export const avatarTints = ['#0F5446', '#3B5BA9', '#9A4F2E', '#6B4FA0', '#2F7A3E', '#A23E62', '#5E6B2A'] as const;

// One quiet hue per kind of document, used for the category tiles.
export const categoryTints: Record<string, { light: [string, string]; dark: [string, string] }> = {
  bill: { light: ['#FBF0DF', '#9A5B0C'], dark: ['#2E2410', '#F0B865'] },
  warranty: { light: ['#EAF0FB', '#2F55A4'], dark: ['#152036', '#8DB0F0'] },
  insurance: { light: ['#E4F3F0', '#0E6B62'], dark: ['#123230', '#7FD8CB'] },
  identity: { light: ['#F1ECF8', '#6B4FA0'], dark: ['#231B33', '#BFA6EA'] },
  vehicle: { light: ['#EEF1F3', '#3E5463'], dark: ['#1A2227', '#A5BCCB'] },
  bank: { light: ['#E8F3EA', '#2F7A3E'], dark: ['#13281A', '#8FD39E'] },
  property: { light: ['#F6EEE6', '#8A5230'], dark: ['#2B1E15', '#E3B08E'] },
  education: { light: ['#EDF0FA', '#4351A0'], dark: ['#1A1E36', '#A9B3EE'] },
  work: { light: ['#F2EFEA', '#5C5346'], dark: ['#24211C', '#CFC4B2'] },
  lab_report: { light: ['#FBEAEE', '#A23E62'], dark: ['#33161F', '#EE9DB8'] },
  prescription: { light: ['#FBEAEE', '#A23E62'], dark: ['#33161F', '#EE9DB8'] },
  medical_other: { light: ['#FBEAEE', '#A23E62'], dark: ['#33161F', '#EE9DB8'] },
  other: { light: ['#F1F3F7', '#5B6475'], dark: ['#1F293B', '#A3ADC2'] },
};
