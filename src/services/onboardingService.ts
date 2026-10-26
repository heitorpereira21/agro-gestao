import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { ResolvedTourIdentity } from '../domain/onboardingTour';
import { OnboardingProgress, StaffMember } from '../domain/types';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { buildAuthorizedEmails } from './firestoreService';

const COLLECTION = 'onboarding_progress';

export function subscribeToOnboardingProgress(
  identity: ResolvedTourIdentity,
  onLoaded: (progress: OnboardingProgress | null) => void,
  onError?: (err: Error) => void
): () => void {
  const ref = doc(db, COLLECTION, identity.userKey);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onLoaded(null);
        return;
      }
      onLoaded({
        id: snap.id,
        ...(snap.data() as Omit<OnboardingProgress, 'id'>),
      });
    },
    (err) => {
      console.error(
        'Firestore Error: ',
        JSON.stringify({
          error: err.message,
          operationType: OperationType.GET,
          path: `${COLLECTION}/${identity.userKey}`,
        })
      );
      onError?.(err);
    }
  );
}

export async function startOrRestartOnboardingTour(params: {
  identity: ResolvedTourIdentity;
  firstStepId: string;
  totalSteps: number;
  staffDirectory: Pick<StaffMember, 'email' | 'active'>[];
  actorEmail: string;
}): Promise<void> {
  const { identity, firstStepId, totalSteps, staffDirectory, actorEmail } = params;
  const path = `${COLLECTION}/${identity.userKey}`;
  const ref = doc(db, COLLECTION, identity.userKey);
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [actorEmail]);
  const nowIso = new Date().toISOString();

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        userKey: identity.userKey,
        ownerUid: identity.ownerUid,
        staffId: identity.staffId,
        roleSnapshot: identity.role,
        status: 'IN_PROGRESS',
        currentStepId: firstStepId.slice(0, 64),
        currentStepIndex: 0,
        totalSteps: Math.max(1, Math.min(20, totalSteps)),
        startedCount: 1,
        isDemo: identity.isDemo,
        authorizedEmails,
        createdByUid: identity.ownerUid,
        startedAtIso: nowIso,
        completedAtIso: '',
        dismissedAtIso: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const existingData = existingSnap.data() as Omit<OnboardingProgress, 'id'>;
    await updateDoc(ref, {
      staffId: identity.staffId,
      roleSnapshot: identity.role,
      status: 'IN_PROGRESS',
      currentStepId: firstStepId.slice(0, 64),
      currentStepIndex: 0,
      totalSteps: Math.max(1, Math.min(20, totalSteps)),
      startedCount: (existingData.startedCount ?? 0) + 1,
      authorizedEmails,
      startedAtIso: nowIso,
      completedAtIso: '',
      dismissedAtIso: '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveOnboardingStepProgress(params: {
  identity: ResolvedTourIdentity;
  stepId: string;
  stepIndex: number;
  totalSteps: number;
  staffDirectory: Pick<StaffMember, 'email' | 'active'>[];
  actorEmail: string;
}): Promise<void> {
  const { identity, stepId, stepIndex, totalSteps, staffDirectory, actorEmail } = params;
  const path = `${COLLECTION}/${identity.userKey}`;
  const ref = doc(db, COLLECTION, identity.userKey);
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [actorEmail]);
  const safeIndex = Math.max(0, Math.min(20, stepIndex));
  const safeTotal = Math.max(1, Math.min(20, totalSteps));

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        userKey: identity.userKey,
        ownerUid: identity.ownerUid,
        staffId: identity.staffId,
        roleSnapshot: identity.role,
        status: 'IN_PROGRESS',
        currentStepId: stepId.slice(0, 64),
        currentStepIndex: safeIndex,
        totalSteps: safeTotal,
        startedCount: 1,
        isDemo: identity.isDemo,
        authorizedEmails,
        createdByUid: identity.ownerUid,
        startedAtIso: new Date().toISOString(),
        completedAtIso: '',
        dismissedAtIso: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const existingData = existingSnap.data() as Omit<OnboardingProgress, 'id'>;
    if (existingData.status !== 'IN_PROGRESS') {
      return;
    }

    await updateDoc(ref, {
      staffId: identity.staffId,
      roleSnapshot: identity.role,
      currentStepId: stepId.slice(0, 64),
      currentStepIndex: safeIndex,
      totalSteps: safeTotal,
      authorizedEmails,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function dismissOnboardingTour(params: {
  identity: ResolvedTourIdentity;
  stepId: string;
  stepIndex: number;
  totalSteps: number;
  staffDirectory: Pick<StaffMember, 'email' | 'active'>[];
  actorEmail: string;
}): Promise<void> {
  const { identity, stepId, stepIndex, totalSteps, staffDirectory, actorEmail } = params;
  const path = `${COLLECTION}/${identity.userKey}`;
  const ref = doc(db, COLLECTION, identity.userKey);
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [actorEmail]);
  const nowIso = new Date().toISOString();
  const safeIndex = Math.max(0, Math.min(20, stepIndex));
  const safeTotal = Math.max(1, Math.min(20, totalSteps));

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        userKey: identity.userKey,
        ownerUid: identity.ownerUid,
        staffId: identity.staffId,
        roleSnapshot: identity.role,
        status: 'DISMISSED',
        currentStepId: stepId.slice(0, 64),
        currentStepIndex: safeIndex,
        totalSteps: safeTotal,
        startedCount: 0,
        isDemo: identity.isDemo,
        authorizedEmails,
        createdByUid: identity.ownerUid,
        startedAtIso: '',
        completedAtIso: '',
        dismissedAtIso: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    await updateDoc(ref, {
      staffId: identity.staffId,
      roleSnapshot: identity.role,
      status: 'DISMISSED',
      currentStepId: stepId.slice(0, 64),
      currentStepIndex: safeIndex,
      totalSteps: safeTotal,
      authorizedEmails,
      dismissedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function completeOnboardingTour(params: {
  identity: ResolvedTourIdentity;
  totalSteps: number;
  staffDirectory: Pick<StaffMember, 'email' | 'active'>[];
  actorEmail: string;
}): Promise<void> {
  const { identity, totalSteps, staffDirectory, actorEmail } = params;
  const path = `${COLLECTION}/${identity.userKey}`;
  const ref = doc(db, COLLECTION, identity.userKey);
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [actorEmail]);
  const nowIso = new Date().toISOString();
  const safeTotal = Math.max(1, Math.min(20, totalSteps));

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        userKey: identity.userKey,
        ownerUid: identity.ownerUid,
        staffId: identity.staffId,
        roleSnapshot: identity.role,
        status: 'COMPLETED',
        currentStepId: 'completion',
        currentStepIndex: safeTotal,
        totalSteps: safeTotal,
        startedCount: 1,
        isDemo: identity.isDemo,
        authorizedEmails,
        createdByUid: identity.ownerUid,
        startedAtIso: nowIso,
        completedAtIso: nowIso,
        dismissedAtIso: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const existingData = existingSnap.data() as Omit<OnboardingProgress, 'id'>;
    if (existingData.status !== 'IN_PROGRESS') {
      // Restart then complete if somehow triggered directly
      await updateDoc(ref, {
        staffId: identity.staffId,
        roleSnapshot: identity.role,
        status: 'IN_PROGRESS',
        currentStepId: 'dashboard',
        currentStepIndex: 0,
        totalSteps: safeTotal,
        startedCount: (existingData.startedCount ?? 0) + 1,
        authorizedEmails,
        startedAtIso: existingData.startedAtIso || nowIso,
        completedAtIso: '',
        dismissedAtIso: '',
        updatedAt: serverTimestamp(),
      });
    }

    await updateDoc(ref, {
      staffId: identity.staffId,
      roleSnapshot: identity.role,
      status: 'COMPLETED',
      currentStepId: 'completion',
      currentStepIndex: safeTotal,
      totalSteps: safeTotal,
      authorizedEmails,
      completedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
