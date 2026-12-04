import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { FastifyReply } from 'fastify';
import type { LoginResponse } from '@voc/shared';
import { findUserByGoogleEmail, toPolicy } from './access/store.js';
import { issueSession } from './auth.js';
import { env } from './config.js';

const googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

function httpError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

/** 校验 Google 登录按钮返回的 ID token。弹窗模式只核对 JavaScript 来源，不走重定向。 */
export async function loginWithGoogleCredential(
  credential: string,
  reply: FastifyReply,
): Promise<LoginResponse> {
  const token = credential.trim();
  if (!env.googleClientId) {
    throw httpError(500, '请先在服务端配置 GOOGLE_CLIENT_ID');
  }
  if (!token) throw httpError(400, '缺少 Google 凭证');

  let email = '';
  try {
    const { payload } = await jwtVerify(token, googleJwks, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: env.googleClientId,
    });
    email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    const verified = payload.email_verified === true || payload.email_verified === 'true';
    if (!email || !verified) throw new Error('email not verified');
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode) throw err;
    throw httpError(401, 'Google 登录校验失败，请重试');
  }

  const found = await findUserByGoogleEmail(email);
  if (!found) throw httpError(401, '这个 Google 账号未开通或已停用');

  const access = toPolicy(found.user, found.access);
  const session = await issueSession(reply, found.user.username, found.user.userId);
  return {
    userId: session.userId,
    username: access.username,
    sessionKey: session.sessionKey,
    access,
  };
}
