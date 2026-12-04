/** 现有内部账号 → Google 邮箱。登录和界面都认邮箱，库里的 username 先不动。 */
const LEGACY_USERNAME_BY_EMAIL: Record<string, string> = {
  'milolu1996@gmail.com': 'admin',
  'zhaowi0503@gmail.com': 'wi',
  'tigerxhb@gmail.com': 'wy',
  'wingw1940@gmail.com': 'xhb',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeGoogleEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    throw Object.assign(new Error('请填写有效的 Google 邮箱'), { statusCode: 400 });
  }
  return email;
}

export function legacyUsernameForEmail(email: string): string | null {
  return LEGACY_USERNAME_BY_EMAIL[email.trim().toLowerCase()] ?? null;
}

/** 界面展示用：旧用户名显示成绑定的 Gmail，新账号本身就是邮箱。 */
export function googleEmailForUsername(username: string): string {
  const key = username.trim().toLowerCase();
  for (const [email, legacy] of Object.entries(LEGACY_USERNAME_BY_EMAIL)) {
    if (legacy === key) return email;
  }
  return key;
}
