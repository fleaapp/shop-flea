export function adminNotificationPath(type: string, userId?: string | null): string | null {
  switch (type) {
    case 'admin_signup': return userId ? `/seller/${userId}` : '/admin/users';
    case 'admin_contact': return '/admin?section=contact';
    case 'admin_support': return '/admin?section=support';
    case 'admin_dispute': return '/admin/refunds';
    default: return null;
  }
}
export function isAdminPushPath(path: unknown): path is string {
  return typeof path === 'string' && (/^\/admin(?:\/|\?|$)/.test(path) || /^\/seller\/[0-9a-f-]{36}$/i.test(path));
}
let audio: AudioContext | undefined;
export function enableAdminChime() {
  try { audio ??= new AudioContext(); void audio.resume(); } catch { /* browser audio unavailable */ }
}
export function playAdminChime() {
  try {
    if (sessionStorage.getItem('flea-admin-sound') !== 'on' || !audio) return;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.connect(gain); gain.connect(audio.destination);
    oscillator.frequency.value = 660;
    gain.gain.setValueAtTime(0.08,audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001,audio.currentTime+0.18);
    oscillator.start(); oscillator.stop(audio.currentTime+0.2);
  } catch { /* optional audio never blocks alerts */ }
}
