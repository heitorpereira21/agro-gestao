import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { UserRole } from '../../src/domain/types';
import { StockRequestRepository } from '../repositories/StockRequestRepository';

export interface VerifiedAdminUser {
  uid: string;
  email: string;
  name: string;
  idToken: string;
}

export interface AuthenticatedRequest extends Request {
  adminUser?: VerifiedAdminUser;
}

export type VerifyIdTokenFn = (
  idToken: string
) => Promise<{ uid: string; email?: string; email_verified?: boolean; name?: string }>;

function getDefaultVerifyIdToken(): VerifyIdTokenFn {
  // Verifying Firebase ID tokens requires only projectId and does NOT require IAM or billing.
  const app = getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseConfig.projectId });
  const auth = getAuth(app);
  return (token: string) => auth.verifyIdToken(token);
}

export function createFirebaseAdminAuthMiddleware(options: {
  allowedAdminEmails: string[];
  repository?: Pick<StockRequestRepository, 'findStaffByEmail' | 'appendAudit'>;
  verifyIdToken?: VerifyIdTokenFn;
}) {
  const allowedSet = new Set(options.allowedAdminEmails.map((e) => e.trim().toLowerCase()));
  const verifyToken = options.verifyIdToken ?? getDefaultVerifyIdToken();

  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Token de autenticação Firebase ausente.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Token de autenticação inválido.' });
      return;
    }

    try {
      const decoded = await verifyToken(token);
      const email = (decoded.email ?? '').trim().toLowerCase();

      if (!decoded.email_verified || !email) {
        res.status(403).json({
          error: 'Conta sem e-mail verificado não possui acesso administrativo.',
        });
        return;
      }

      const staffMember = options.repository
        ? await options.repository.findStaffByEmail(email)
        : null;

      const isBootstrappedAllowlisted = allowedSet.has(email);
      const hasStaffOverrideBlock =
        staffMember !== null &&
        (!staffMember.active || staffMember.role !== UserRole.ADMINISTRADOR);
      const isDirectoryAdmin =
        staffMember !== null &&
        staffMember.active &&
        staffMember.role === UserRole.ADMINISTRADOR;

      // A allowlist do .env (ADMIN_ALLOWED_EMAILS) sempre concede acesso,
      // independente de cadastro no staff_directory. Isso permite bootstrap
      // do primeiro administrador mesmo antes de implantar regras do Firestore.
      const isAdminByAllowlist = isBootstrappedAllowlisted;

      if (
        (!isAdminByAllowlist && !isDirectoryAdmin) ||
        (!isAdminByAllowlist && hasStaffOverrideBlock)
      ) {
        if (options.repository) {
          await options.repository.appendAudit({
            id: `waud_${crypto.randomUUID()}`,
            createdAtIso: new Date().toISOString(),
            eventType: 'ADMIN_PERMISSION_DENIED',
            actorEmail: email,
            summary: `Tentativa de acesso administrativo bloqueada para ${email}.`,
          });
        }
        res.status(403).json({
          error: 'Acesso restrito a administradores verificados e ativos do Agro Real Gestão.',
        });
        return;
      }

      req.adminUser = {
        uid: decoded.uid,
        email,
        name: staffMember?.name || decoded.name || email,
        idToken: token,
      };
      next();
    } catch {
      res.status(401).json({ error: 'Falha ao validar token de sessão Firebase.' });
    }
  };
}
