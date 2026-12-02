import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type Database from 'better-sqlite3';
import type { WorkspaceRole } from '../src/types.ts';

function getSigningSecret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const secretPath = path.resolve(process.cwd(), 'data', '.jwt_secret');
  fs.mkdirSync(path.dirname(secretPath), { recursive: true });
  if (fs.existsSync(secretPath)) {
    return fs.readFileSync(secretPath, 'utf8').trim();
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretPath, generated, { mode: 0o600 });
  return generated;
}

export interface JwtPayload {
  sub: string;
  email: string;
  jti: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signJwt(userId: string, email: string, ttlSeconds = 900): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload: JwtPayload = {
    sub: userId,
    email,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + ttlSeconds,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', getSigningSecret()).update(`${header}.${body}`).digest()
  );
  return `${header}.${body}.${sig}`;
}

export function verifyJwt(token: string): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', getSigningSecret()).update(`${header}.${body}`).digest()
  );
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const decoded = JSON.parse(base64UrlDecode(body)) as JwtPayload;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function issueRefreshToken(
  db: Database.Database,
  userId: string,
  familyId = crypto.randomUUID()
): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();
  db.prepare(
    `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, NULL)`
  ).run(crypto.randomUUID(), userId, tokenHash, familyId, expiresAt);
  return rawToken;
}

export interface AuthenticatedRequest extends Request {
  user?: { id: string; email: string };
  workspaceRole?: WorkspaceRole;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({
      type: 'https://httpstatuses.com/401',
      title: 'Unauthorized',
      status: 401,
      detail: 'Missing or invalid Bearer token.',
    });
    return;
  }
  const payload = verifyJwt(authHeader.slice(7));
  if (!payload) {
    res.status(401).json({
      type: 'https://httpstatuses.com/401',
      title: 'Token Expired or Invalid',
      status: 401,
      detail: 'Access token is invalid or expired.',
    });
    return;
  }
  req.user = { id: payload.sub, email: payload.email };
  next();
}

const ROLE_WEIGHT: Record<WorkspaceRole, number> = {
  Viewer: 1,
  Member: 2,
  Owner: 3,
};

export function requireWorkspaceRole(db: Database.Database, minRole: WorkspaceRole) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const workspaceId = req.params.wId || req.body?.workspaceId;
    if (!workspaceId || !req.user) {
      res.status(400).json({ title: 'Bad Request', status: 400, detail: 'Missing workspace context.' });
      return;
    }
    const row = db
      .prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
      .get(workspaceId, req.user.id) as { role: WorkspaceRole } | undefined;

    if (!row || ROLE_WEIGHT[row.role] < ROLE_WEIGHT[minRole]) {
      res.status(403).json({
        type: 'https://httpstatuses.com/403',
        title: 'Forbidden',
        status: 403,
        detail: `Requires at least ${minRole} role in this workspace.`,
      });
      return;
    }
    req.workspaceRole = row.role;
    next();
  };
}
