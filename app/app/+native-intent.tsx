// Google sign-in returns to carekagaz://auth?code=…; the code is handled where
// the browser was opened, so send that link to the home screen. Files shared
// from WhatsApp, Gmail or Files arrive as carekagaz://dataUrl=…; the share
// handler in the root layout picks them up, so open Home underneath.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return path.includes('auth') || path.includes('dataUrl=') ? '/' : path;
}
