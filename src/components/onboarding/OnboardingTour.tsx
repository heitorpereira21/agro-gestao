import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Compass, X } from 'lucide-react';
import { toast } from 'sonner';
import { useApp } from '../../context/AppContext';
import {
  buildTourStepsForRole,
  ClampedSpotlightBox,
  computeClampedSpotlightBox,
  computeFloatingCardPlacement,
  resolveResumedStepIndex,
  resolveTourIdentity,
  TOUR_COMPLETION_COPY,
  TOUR_WELCOME_COPY,
} from '../../domain/onboardingTour';
import { canAccessSection } from '../../domain/permissions';
import { AppSection, OnboardingProgress, ROLE_LABELS } from '../../domain/types';
import {
  completeOnboardingTour,
  dismissOnboardingTour,
  saveOnboardingStepProgress,
  startOrRestartOnboardingTour,
  subscribeToOnboardingProgress,
} from '../../services/onboardingService';
import { BrandLogo } from '../ui/BrandLogo';
import { Button } from '../ui/Primitives';

type TourPhase = 'IDLE' | 'WELCOME' | 'RUNNING' | 'COMPLETION';

interface OnboardingTourProps {
  activeSection: AppSection;
  onNavigate: (section: AppSection) => void;
  replayRequestId: number;
}

function isDomElementVisible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 4 && rect.height > 4;
}

function findFirstVisibleTarget(selectors: readonly string[]): HTMLElement | null {
  for (const selector of selectors) {
    const matches = document.querySelectorAll(selector);
    for (let i = 0; i < matches.length; i += 1) {
      const candidate = matches[i];
      if (isDomElementVisible(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

export const OnboardingTour: React.FC<OnboardingTourProps> = ({
  activeSection,
  onNavigate,
  replayRequestId,
}) => {
  const { authReady, session, isOpenDemoSession, dataLoading, staffDirectory } = useApp();
  const prefersReducedMotion = usePrefersReducedMotion();

  const dialogTitleId = useId();
  const dialogDescId = useId();
  const maskId = useId().replace(/:/g, '');

  const identity = useMemo(
    () => resolveTourIdentity(authReady, session, isOpenDemoSession),
    [authReady, session, isOpenDemoSession]
  );

  const steps = useMemo(
    () => (session ? buildTourStepsForRole(session.activeRole) : []),
    [session]
  );

  const [phase, setPhase] = useState<TourPhase>('IDLE');
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [resolvingTarget, setResolvingTarget] = useState<boolean>(false);
  const [spotlight, setSpotlight] = useState<ClampedSpotlightBox | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1440,
    height: typeof window !== 'undefined' ? window.innerHeight : 900,
  }));
  const [cardHeight, setCardHeight] = useState<number>(232);

  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [progressDoc, setProgressDoc] = useState<OnboardingProgress | null>(null);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const primaryActionRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusedElementRef = useRef<HTMLElement | null>(null);
  const activeTargetElementRef = useRef<HTMLElement | null>(null);
  const directionRef = useRef<1 | -1>(1);
  const evaluatedAutoStartKeysRef = useRef<Set<string>>(new Set());
  const lastHandledReplayIdRef = useRef<number>(replayRequestId);
  const activeRunTokenRef = useRef<number>(0);

  // Reset UI phase cleanly when operator identity changes (e.g. login/logout or profile switch)
  const previousUserKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const nextKey = identity?.userKey ?? null;
    if (previousUserKeyRef.current !== nextKey) {
      previousUserKeyRef.current = nextKey;
      activeRunTokenRef.current += 1;
      setPhase('IDLE');
      setStepIndex(0);
      setSpotlight(null);
      setResolvingTarget(false);
    }
  }, [identity?.userKey]);

  // Subscribe to persistent per-user progress in Cloud Firestore
  useEffect(() => {
    if (!identity) {
      setLoadedKey(null);
      setProgressDoc(null);
      return;
    }

    let active = true;
    const unsubscribe = subscribeToOnboardingProgress(
      identity,
      (docData) => {
        if (!active) return;
        setProgressDoc(docData);
        setLoadedKey(identity.userKey);
      },
      () => {
        if (!active) return;
        // On transient read issue, mark loaded so UI remains usable without blocking
        setLoadedKey(identity.userKey);
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [identity]);

  // First-visit auto-presentation & interrupted-tour resumption
  useEffect(() => {
    if (!identity || !session) return;
    if (dataLoading) return;
    if (loadedKey !== identity.userKey) return;
    if (steps.length === 0) return;
    if (phase !== 'IDLE') return;
    if (evaluatedAutoStartKeysRef.current.has(identity.userKey)) return;

    // Case 1: Never started/dismissed/completed -> show Welcome window on first Dashboard visit
    if (!progressDoc) {
      if (activeSection !== 'dashboard') {
        return;
      }
      evaluatedAutoStartKeysRef.current.add(identity.userKey);
      const timer = window.setTimeout(() => {
        previousFocusedElementRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setPhase('WELCOME');
      }, 240);
      return () => window.clearTimeout(timer);
    }

    // Case 2: Interrupted IN_PROGRESS tour -> resume at saved step
    if (progressDoc.status === 'IN_PROGRESS') {
      evaluatedAutoStartKeysRef.current.add(identity.userKey);
      const resumedIdx = resolveResumedStepIndex(
        steps,
        progressDoc.currentStepId,
        progressDoc.currentStepIndex
      );
      const timer = window.setTimeout(() => {
        previousFocusedElementRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        directionRef.current = 1;
        if (resumedIdx >= steps.length) {
          setStepIndex(Math.max(0, steps.length - 1));
          setPhase('COMPLETION');
        } else {
          setStepIndex(resumedIdx);
          setPhase('RUNNING');
        }
      }, 240);
      return () => window.clearTimeout(timer);
    }

    // Case 3: COMPLETED or DISMISSED -> never auto-open again
    evaluatedAutoStartKeysRef.current.add(identity.userKey);
  }, [identity, session, dataLoading, loadedKey, progressDoc, steps, activeSection, phase]);

  // Manual "Refazer tour" trigger
  useEffect(() => {
    if (replayRequestId === lastHandledReplayIdRef.current) return;
    lastHandledReplayIdRef.current = replayRequestId;

    if (!identity || !session || steps.length === 0) return;

    evaluatedAutoStartKeysRef.current.add(identity.userKey);
    previousFocusedElementRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    directionRef.current = 1;
    const firstStep = steps[0];
    if (activeSection !== firstStep.section) {
      onNavigate(firstStep.section);
    }
    setStepIndex(0);
    setPhase('RUNNING');

    void startOrRestartOnboardingTour({
      identity,
      firstStepId: firstStep.id,
      totalSteps: steps.length,
      staffDirectory,
      actorEmail: session.authEmail,
    }).catch((err) => {
      console.error('Falha ao reiniciar progresso do tour:', err);
    });
  }, [replayRequestId, identity, session, steps, activeSection, onNavigate, staffDirectory]);

  // Measure popover card height for collision-free placement
  useEffect(() => {
    if (phase !== 'RUNNING' || !cardRef.current) return;
    const el = cardRef.current;
    const updateHeight = () => {
      const rect = el.getBoundingClientRect();
      if (rect.height > 40) {
        setCardHeight(Math.round(rect.height));
      }
    };
    updateHeight();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateHeight);
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, [phase, stepIndex]);

  // Keep viewport & target spotlight synchronized on scroll and resize
  const refreshActiveSpotlight = useCallback(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setViewport({ width: vw, height: vh });

    const el = activeTargetElementRef.current;
    if (el && isDomElementVisible(el)) {
      const rect = el.getBoundingClientRect();
      setSpotlight(computeClampedSpotlightBox(rect, { width: vw, height: vh }, 8));
    }
  }, []);

  useEffect(() => {
    if (phase !== 'RUNNING') return;
    const handleSync = () => {
      window.requestAnimationFrame(refreshActiveSpotlight);
    };
    window.addEventListener('resize', handleSync, { passive: true });
    window.addEventListener('scroll', handleSync, { passive: true, capture: true });
    return () => {
      window.removeEventListener('resize', handleSync);
      window.removeEventListener('scroll', handleSync, true);
    };
  }, [phase, refreshActiveSpotlight]);

  // Cross-route navigation + target polling + safe automatic skip when target is unavailable
  useEffect(() => {
    if (phase !== 'RUNNING' || !session || !identity) return;

    if (steps.length === 0) {
      setPhase('IDLE');
      return;
    }

    if (stepIndex < 0) {
      setStepIndex(0);
      return;
    }

    if (stepIndex >= steps.length) {
      setPhase('COMPLETION');
      return;
    }

    const currentStep = steps[stepIndex];

    // Enforce real RBAC check before attempting navigation
    if (!canAccessSection(session.activeRole, currentStep.section)) {
      const delta = directionRef.current;
      const nextIdx = stepIndex + delta;
      if (nextIdx >= steps.length) {
        setPhase('COMPLETION');
      } else if (nextIdx < 0) {
        setStepIndex(0);
      } else {
        setStepIndex(nextIdx);
      }
      return;
    }

    if (activeSection !== currentStep.section) {
      setResolvingTarget(true);
      onNavigate(currentStep.section);
      return;
    }

    const token = ++activeRunTokenRef.current;
    setResolvingTarget(true);

    let attempts = 0;
    const maxAttempts = 24; // up to ~1.2s for view mount & layout stabilization
    let timerId: number | null = null;

    const tryLocateTarget = () => {
      if (activeRunTokenRef.current !== token) return;

      const found = findFirstVisibleTarget(currentStep.targets);
      if (found) {
        activeTargetElementRef.current = found;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const initialRect = found.getBoundingClientRect();

        // Scroll target cleanly into view when needed
        const stickyHeaderOffset = 80;
        const bottomSafeZone = vw < 1024 ? 84 : 32;
        const behavior: ScrollBehavior = prefersReducedMotion ? 'auto' : 'smooth';

        if (initialRect.height > vh * 0.68) {
          // Tall section (e.g. dashboard overview or data table): align top below sticky header
          if (Math.abs(initialRect.top - stickyHeaderOffset) > 36) {
            const targetScrollY = Math.max(0, window.scrollY + initialRect.top - stickyHeaderOffset);
            window.scrollTo({ top: targetScrollY, behavior });
          }
        } else if (
          initialRect.top < stickyHeaderOffset ||
          initialRect.bottom > vh - bottomSafeZone
        ) {
          found.scrollIntoView({
            block: 'center',
            inline: 'nearest',
            behavior,
          });
        }

        // Measure after scroll initiation and once again after smooth settle
        const applyMeasurement = () => {
          if (activeRunTokenRef.current !== token) return;
          const nextVw = window.innerWidth;
          const nextVh = window.innerHeight;
          setViewport({ width: nextVw, height: nextVh });
          const rect = found.getBoundingClientRect();
          setSpotlight(computeClampedSpotlightBox(rect, { width: nextVw, height: nextVh }, 8));
          setResolvingTarget(false);
        };

        window.requestAnimationFrame(applyMeasurement);
        timerId = window.setTimeout(applyMeasurement, prefersReducedMotion ? 20 : 220);

        void saveOnboardingStepProgress({
          identity,
          stepId: currentStep.id,
          stepIndex,
          totalSteps: steps.length,
          staffDirectory,
          actorEmail: session.authEmail,
        }).catch(() => {
          // Non-blocking background persistence
        });
        return;
      }

      attempts += 1;
      if (attempts < maxAttempts) {
        timerId = window.setTimeout(tryLocateTarget, 50);
        return;
      }

      // Target does not exist or is hidden -> skip step safely without crashing
      activeTargetElementRef.current = null;
      setSpotlight(null);
      setResolvingTarget(false);

      const delta = directionRef.current;
      const fallbackIdx = stepIndex + delta;
      if (fallbackIdx >= steps.length) {
        setPhase('COMPLETION');
      } else if (fallbackIdx < 0) {
        setPhase('COMPLETION');
      } else {
        setStepIndex(fallbackIdx);
      }
    };

    tryLocateTarget();

    return () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    phase,
    stepIndex,
    steps,
    activeSection,
    session,
    identity,
    onNavigate,
    prefersReducedMotion,
    staffDirectory,
  ]);

  // Restore focus cleanly when tour closes; auto-focus primary CTA when phase/step settles
  const closeAndRestoreFocus = useCallback(() => {
    activeTargetElementRef.current = null;
    setSpotlight(null);
    setResolvingTarget(false);
    setPhase('IDLE');
    const prev = previousFocusedElementRef.current;
    if (prev && typeof prev.focus === 'function') {
      window.requestAnimationFrame(() => prev.focus());
    }
  }, []);

  useEffect(() => {
    if (phase === 'IDLE') return;
    const raf = window.requestAnimationFrame(() => {
      primaryActionRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [phase, stepIndex]);

  const handleStartFromWelcome = async () => {
    if (!identity || !session || steps.length === 0) return;
    directionRef.current = 1;
    const firstStep = steps[0];
    if (activeSection !== firstStep.section) {
      onNavigate(firstStep.section);
    }
    setStepIndex(0);
    setPhase('RUNNING');

    try {
      await startOrRestartOnboardingTour({
        identity,
        firstStepId: firstStep.id,
        totalSteps: steps.length,
        staffDirectory,
        actorEmail: session.authEmail,
      });
    } catch (err) {
      console.error('Erro ao iniciar tour:', err);
    }
  };

  const handleDismissWelcome = async () => {
    if (!identity || !session) {
      closeAndRestoreFocus();
      return;
    }
    closeAndRestoreFocus();
    toast.info('Você pode iniciar o tour a qualquer momento em "Refazer tour".');
    try {
      await dismissOnboardingTour({
        identity,
        stepId: steps[0]?.id ?? 'dashboard',
        stepIndex: 0,
        totalSteps: Math.max(1, steps.length),
        staffDirectory,
        actorEmail: session.authEmail,
      });
    } catch (err) {
      console.error('Erro ao dispensar boas-vindas do tour:', err);
    }
  };

  const handleSkipTour = useCallback(async () => {
    const currentStepId =
      phase === 'COMPLETION'
        ? 'completion'
        : steps[stepIndex]?.id ?? steps[0]?.id ?? 'dashboard';
    closeAndRestoreFocus();
    if (!identity || !session) return;

    try {
      await dismissOnboardingTour({
        identity,
        stepId: currentStepId,
        stepIndex,
        totalSteps: Math.max(1, steps.length),
        staffDirectory,
        actorEmail: session.authEmail,
      });
    } catch (err) {
      console.error('Erro ao salvar dispensa do tour:', err);
    }
  }, [phase, steps, stepIndex, closeAndRestoreFocus, identity, session, staffDirectory]);

  const handlePrevious = useCallback(() => {
    directionRef.current = -1;
    if (phase === 'COMPLETION') {
      setStepIndex(Math.max(0, steps.length - 1));
      setPhase('RUNNING');
      return;
    }
    if (stepIndex > 0) {
      setStepIndex((idx) => Math.max(0, idx - 1));
    }
  }, [phase, stepIndex, steps.length]);

  const handleNextOrAdvanceToCompletion = useCallback(() => {
    directionRef.current = 1;
    if (stepIndex + 1 < steps.length) {
      setStepIndex(stepIndex + 1);
      return;
    }
    setPhase('COMPLETION');
    if (identity && session) {
      void saveOnboardingStepProgress({
        identity,
        stepId: 'completion',
        stepIndex: steps.length,
        totalSteps: Math.max(1, steps.length),
        staffDirectory,
        actorEmail: session.authEmail,
      }).catch(() => {});
    }
  }, [stepIndex, steps.length, identity, session, staffDirectory]);

  const handleCompleteTour = useCallback(async () => {
    closeAndRestoreFocus();
    if (activeSection !== 'dashboard') {
      onNavigate('dashboard');
    }
    if (!identity || !session) return;

    try {
      await completeOnboardingTour({
        identity,
        totalSteps: Math.max(1, steps.length),
        staffDirectory,
        actorEmail: session.authEmail,
      });
    } catch (err) {
      console.error('Erro ao registrar conclusão do tour:', err);
    }
  }, [closeAndRestoreFocus, activeSection, onNavigate, identity, session, steps.length, staffDirectory]);

  // Keyboard navigation & focus containment (Escape, ArrowLeft, ArrowRight, Tab trap)
  useEffect(() => {
    if (phase === 'IDLE') return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (phase === 'WELCOME') {
          void handleDismissWelcome();
        } else {
          void handleSkipTour();
        }
        return;
      }

      if (phase === 'RUNNING') {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleNextOrAdvanceToCompletion();
          return;
        }
        if (e.key === 'ArrowLeft' && stepIndex > 0) {
          e.preventDefault();
          handlePrevious();
          return;
        }
      } else if (phase === 'COMPLETION' && e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrevious();
        return;
      }

      if (e.key === 'Tab' && cardRef.current) {
        const focusable = Array.from(
          cardRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    phase,
    stepIndex,
    handleSkipTour,
    handleNextOrAdvanceToCompletion,
    handlePrevious,
  ]);

  const activeStepForLayout = steps[stepIndex] ?? steps[0];
  const activeProgressRatio =
    steps.length > 0 ? Math.min(1, Math.max(0, (stepIndex + 1) / steps.length)) : 0;

  const cardPlacement = useMemo(() => {
    if (phase !== 'RUNNING' || !activeStepForLayout) {
      return { top: 24, left: 24, width: 360, placement: 'center' as const };
    }
    return computeFloatingCardPlacement({
      spotlight: resolvingTarget ? null : spotlight,
      cardHeight,
      viewport,
      preferredPlacement: activeStepForLayout.preferredPlacement,
    });
  }, [phase, activeStepForLayout, resolvingTarget, spotlight, cardHeight, viewport]);

  useLayoutEffect(() => {
    if (phase !== 'RUNNING') return;
    if (cardRef.current) {
      cardRef.current.style.transform = `translate3d(${cardPlacement.left}px, ${cardPlacement.top}px, 0)`;
      cardRef.current.style.width = `${cardPlacement.width}px`;
    }
    if (progressBarRef.current) {
      progressBarRef.current.style.transform = `scaleX(${activeProgressRatio})`;
    }
  }, [phase, cardPlacement, activeProgressRatio]);

  if (phase === 'IDLE' || !session || steps.length === 0) {
    return null;
  }

  // 1. Welcome Window (Before Tour Starts)
  if (phase === 'WELCOME') {
    return (
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-0 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby={dialogTitleId}
        aria-describedby={dialogDescId}
      >
        <div
          ref={cardRef}
          className="w-full max-w-lg bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-2xl overflow-hidden"
        >
          <div className="bg-[#0A223D] px-6 py-5 text-white flex items-start justify-between gap-4 border-b-2 border-[#92141A]">
            <div className="space-y-2.5">
              <BrandLogo variant="framed" size="xs" />
              <div className="space-y-1">
                <p className="text-xs font-medium text-sky-200/90">
                  Guia Rápido · {ROLE_LABELS[session.activeRole]} ·{' '}
                  <span className="font-mono tabular-nums">{steps.length} etapas</span>
                </p>
                <h2
                  id={dialogTitleId}
                  className="text-lg sm:text-xl font-bold font-display text-white text-balance"
                >
                  {TOUR_WELCOME_COPY.title}
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleDismissWelcome()}
              aria-label="Agora não"
              className="min-h-[40px] min-w-[40px] -mr-2 -mt-1 inline-flex items-center justify-center rounded-lg text-sky-100/80 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-6 space-y-5">
            <p id={dialogDescId} className="text-sm sm:text-base text-slate-700 leading-relaxed">
              {TOUR_WELCOME_COPY.description}
            </p>

            <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-4 py-3 text-xs text-slate-600 leading-relaxed">
              O percurso leva menos de um minuto e apresenta apenas os módulos liberados para o seu
              perfil de acesso. Você também pode revisitá-lo depois em{' '}
              <strong className="font-semibold text-slate-900">Refazer tour</strong>.
            </div>

            <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleDismissWelcome()}
              >
                {TOUR_WELCOME_COPY.dismissLabel}
              </Button>
              <Button
                ref={primaryActionRef}
                type="button"
                variant="primary"
                onClick={() => void handleStartFromWelcome()}
              >
                <Compass className="w-4 h-4" />
                {TOUR_WELCOME_COPY.startLabel}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. Final Step — "Tudo pronto!"
  if (phase === 'COMPLETION') {
    return (
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-0 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby={dialogTitleId}
        aria-describedby={dialogDescId}
      >
        <div
          ref={cardRef}
          className="w-full max-w-md bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-2xl p-6 space-y-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-lg bg-[#EFF4FA] border border-[#C8DAEE] flex items-center justify-center text-[#103E70] shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Etapa final · {ROLE_LABELS[session.activeRole]}
                </p>
                <h2
                  id={dialogTitleId}
                  className="text-lg font-bold text-slate-900 font-display text-balance"
                >
                  {TOUR_COMPLETION_COPY.title}
                </h2>
              </div>
            </div>
          </div>

          <p id={dialogDescId} className="text-sm text-slate-600 leading-relaxed">
            {TOUR_COMPLETION_COPY.description}
          </p>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
            <Button type="button" variant="outline" size="sm" onClick={handlePrevious}>
              <ArrowLeft className="w-4 h-4" />
              Anterior
            </Button>
            <Button
              ref={primaryActionRef}
              type="button"
              variant="primary"
              onClick={() => void handleCompleteTour()}
            >
              {TOUR_COMPLETION_COPY.primaryLabel}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // 3. Active Interactive Spotlight Step (1..N)
  const currentStep = steps[stepIndex] ?? steps[0];
  const isLastFeatureStep = stepIndex === steps.length - 1;

  return (
    <div className="fixed inset-0 z-50 pointer-events-none" aria-live="polite">
      {/* Screen-reader live step announcement */}
      <span className="sr-only">
        {`Etapa ${stepIndex + 1} de ${steps.length}: ${currentStep.title}. ${currentStep.description}`}
      </span>

      {/* Discreet SVG Spotlight Overlay with Rounded Cutout & Crisp Highlight Frame */}
      <svg
        className="fixed inset-0 w-full h-full pointer-events-auto"
        aria-hidden="true"
      >
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {spotlight && !resolvingTarget && (
              <rect
                x={spotlight.left}
                y={spotlight.top}
                width={spotlight.width}
                height={spotlight.height}
                rx="12"
                ry="12"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(15, 23, 42, 0.56)"
          mask={`url(#${maskId})`}
        />
        {spotlight && !resolvingTarget && (
          <>
            <rect
              x={Math.max(1, spotlight.left - 2)}
              y={Math.max(1, spotlight.top - 2)}
              width={spotlight.width + 4}
              height={spotlight.height + 4}
              rx="14"
              ry="14"
              fill="none"
              stroke="rgba(16, 62, 112, 0.38)"
              strokeWidth="4"
            />
            <rect
              x={spotlight.left}
              y={spotlight.top}
              width={spotlight.width}
              height={spotlight.height}
              rx="12"
              ry="12"
              fill="none"
              stroke="#60A5FA"
              strokeWidth="2"
            />
          </>
        )}
      </svg>

      {/* Floating Explanatory Popover Card */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={dialogTitleId}
        aria-describedby={dialogDescId}
        className={`fixed top-0 left-0 pointer-events-auto bg-white rounded-xl border border-[#DCE4EE] shadow-2xl p-5 space-y-3.5 ${
          prefersReducedMotion ? '' : 'transition-[transform,opacity] duration-150 ease-out'
        }`}
      >
        {/* Top Metadata & Skip Action */}
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-mono font-semibold text-[#103E70] tabular-nums">
            Etapa {stepIndex + 1} de {steps.length}
          </span>
          <button
            type="button"
            onClick={() => void handleSkipTour()}
            className="min-h-[32px] px-1.5 text-xs font-medium text-slate-500 hover:text-[#103E70] hover:underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#103E70] rounded cursor-pointer whitespace-nowrap"
          >
            Pular tour
          </button>
        </div>

        {/* Compositor-friendly Progress Track */}
        <div
          className="h-1 w-full bg-[#F0F4F9] rounded-full overflow-hidden"
          aria-hidden="true"
        >
          <div
            ref={progressBarRef}
            className={`h-full w-full bg-[#103E70] origin-left ${
              prefersReducedMotion ? '' : 'transition-transform duration-150 ease-out'
            }`}
          />
        </div>

        {/* Step Heading & Explanation */}
        <div className="space-y-1.5">
          <h2
            id={dialogTitleId}
            className="text-base font-bold text-slate-900 font-display text-balance"
          >
            {currentStep.title}
          </h2>
          <p id={dialogDescId} className="text-sm text-slate-600 leading-relaxed">
            {currentStep.description}
          </p>
        </div>

        {/* Navigation Controls */}
        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={stepIndex === 0}
            onClick={handlePrevious}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Anterior
          </Button>

          <Button
            ref={primaryActionRef}
            type="button"
            variant="primary"
            size="sm"
            onClick={handleNextOrAdvanceToCompletion}
          >
            {isLastFeatureStep ? (
              <>
                Concluir
                <CheckCircle2 className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                Próximo
                <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
};
