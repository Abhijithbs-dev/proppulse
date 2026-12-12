import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { JwtUserContext, UserRole } from '@proppulse/shared';
import { config } from '../config.js';
import { securityBlockedTotal } from '../lib/metrics.js';

export interface AuthenticatedRequest extends Request {
  user?: JwtUserContext;
}

export function issueUserJwt(user: JwtUserContext): string {
  return jwt.sign(user, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    securityBlockedTotal.inc({ reason: 'rbac' });
    res.status(401).json({ error: 'Missing or invalid Bearer token' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as JwtUserContext;
    req.user = decoded;
    next();
  } catch {
    securityBlockedTotal.inc({ reason: 'rbac' });
    res.status(401).json({ error: 'Invalid or expired JWT' });
    return;
  }
}

export function requireRoles(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: `Forbidden: requires role ${roles.join(' or ')}` });
      return;
    }
    next();
  };
}
