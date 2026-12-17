import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { maskE164Phone } from '../utils/phone';
import {
  AuthorizedStaffRef,
  CatalogProductRef,
  MessageChannelKind,
  PendingStockRequest,
  ServerAuditEntry,
  StockRequestStatus,
  UnknownSenderRecord,
} from '../types/whatsappAudio';
import {
  CreatePendingRequestResult,
  DuplicateReviewError,
  RequestNotFoundError,
  ReviewFinalizePatch,
  StockRequestRepository,
} from './StockRequestRepository';

interface PersistedStoreShape {
  staff: AuthorizedStaffRef[];
  products: CatalogProductRef[];
  requests: PendingStockRequest[];
  audits: ServerAuditEntry[];
  unknownSenders: UnknownSenderRecord[];
}

export function normalizePhoneDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 13 && digits.startsWith('55')) {
    return digits.slice(2);
  }
  if (digits.length === 12 && digits.startsWith('55')) {
    return digits.slice(2);
  }
  return digits;
}

/** Estados de proposta que o administrador ainda pode revisar. */
const REVIEWABLE_STATUSES: ReadonlySet<string> = new Set([
  'PENDENTE_APROVACAO',
  'NEEDS_CLARIFICATION',
]);

/**
 * Atomic file-backed (or `:memory:`) repository for Starter Tier deployments without Cloud SQL / Admin SDK IAM.
 * Enforces in-process write serialization, atomic temp+rename persistence, and exclusive per-request review locks.
 */
export class FileStockRequestRepository implements StockRequestRepository {
  private readonly filePath: string | null;
  private state: PersistedStoreShape;
  private loaded = false;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private readonly activeReviewIds = new Set<string>();

  constructor(
    filePath: string | null = 'server/data/stock-requests.json',
    initialSeed: Partial<PersistedStoreShape> = {}
  ) {
    this.filePath =
      filePath === ':memory:' ? null : filePath ? path.resolve(process.cwd(), filePath) : null;
    this.state = {
      staff: initialSeed.staff ?? [],
      products: initialSeed.products ?? [],
      requests: (initialSeed.requests ?? []).map((r) => ({
        ...r,
        operation: r.operation ?? r.extractedData.operation,
      })),
      audits: initialSeed.audits ?? [],
      unknownSenders: (initialSeed.unknownSenders ?? []).map((u) => ({
        ...u,
        occurrences: u.occurrences ?? 1,
      })),
    };
    if (!this.filePath) {
      this.loaded = true;
    }
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded || !this.filePath) return;
    try {
      const raw = await fs.readFile(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedStoreShape>;
      this.state = {
        staff: Array.isArray(parsed.staff) ? parsed.staff : [],
        products: Array.isArray(parsed.products) ? parsed.products : [],
        requests: Array.isArray(parsed.requests)
          ? parsed.requests.map((r) => ({
              ...r,
              operation: r.operation ?? r.extractedData?.operation ?? 'INDEFINIDA',
            }))
          : [],
        audits: Array.isArray(parsed.audits) ? parsed.audits : [],
        unknownSenders: Array.isArray(parsed.unknownSenders)
          ? parsed.unknownSenders.map((u) => ({
              ...u,
              occurrences: typeof u.occurrences === 'number' ? u.occurrences : 1,
            }))
          : [],
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        throw err;
      }
    }
    this.loaded = true;
  }

  private async persist(): Promise<void> {
    if (!this.filePath) return;
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(this.state, null, 2), 'utf-8');
    await fs.rename(tmpPath, this.filePath);
  }

  private runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(task, task);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public async findStaffByPhone(normalizedDigits: string): Promise<AuthorizedStaffRef | null> {
    await this.ensureLoaded();
    const target = normalizePhoneDigits(normalizedDigits);
    if (!target) return null;
    return (
      this.state.staff.find((member) => {
        const memberDigits = normalizePhoneDigits(member.phone);
        const whatsappDigits = member.whatsappEnabled
          ? normalizePhoneDigits(member.whatsappPhoneE164 ?? '')
          : '';
        return (
          (Boolean(memberDigits) && memberDigits === target) ||
          (Boolean(whatsappDigits) && whatsappDigits === target)
        );
      }) ?? null
    );
  }

  public async findStaffByEmail(email: string): Promise<AuthorizedStaffRef | null> {
    await this.ensureLoaded();
    const target = email.trim().toLowerCase();
    if (!target) return null;
    return this.state.staff.find((member) => member.email.trim().toLowerCase() === target) ?? null;
  }

  public async findProductById(productId: string): Promise<CatalogProductRef | null> {
    await this.ensureLoaded();
    return this.state.products.find((p) => p.id === productId) ?? null;
  }

  public async listActiveCatalog(): Promise<CatalogProductRef[]> {
    await this.ensureLoaded();
    return this.state.products.filter((p) => p.active);
  }

  public async replaceReferenceData(input: {
    staff: AuthorizedStaffRef[];
    products: CatalogProductRef[];
  }): Promise<void> {
    return this.runSerialized(async () => {
      await this.ensureLoaded();
      this.state.staff = [...input.staff];
      this.state.products = [...input.products];
      await this.persist();
    });
  }

  public async findRequestById(id: string): Promise<PendingStockRequest | null> {
    await this.ensureLoaded();
    return this.state.requests.find((r) => r.id === id) ?? null;
  }

  public async findRequestByMessageId(
    messageId: string
  ): Promise<PendingStockRequest | null> {
    await this.ensureLoaded();
    // Inclui mensagens já consumidas como esclarecimento, garantindo idempotência
    // mesmo depois que a proposta deixou o estado NEEDS_CLARIFICATION.
    return (
      this.state.requests.find(
        (r) =>
          r.messageId === messageId ||
          // Mensagem dividida em uma proposta por item: base#1, base#2...
          r.messageId.startsWith(`${messageId}#`) ||
          (r.clarificationMessageIds ?? []).includes(messageId)
      ) ?? null
    );
  }

  public async findOpenClarificationBySender(
    normalizedDigits: string,
    withinMs: number
  ): Promise<PendingStockRequest | null> {
    await this.ensureLoaded();
    const target = normalizePhoneDigits(normalizedDigits);
    if (!target) return null;
    const cutoff = Date.now() - Math.max(0, withinMs);

    const candidates = this.state.requests
      .filter((r) => {
        if (r.status !== 'NEEDS_CLARIFICATION') return false;
        if (normalizePhoneDigits(r.senderPhone) !== target) return false;
        const updated = Date.parse(r.updatedAtIso);
        return Number.isFinite(updated) && updated >= cutoff;
      })
      .sort((a, b) => (b.updatedAtIso ?? '').localeCompare(a.updatedAtIso ?? ''));

    return candidates[0] ?? null;
  }

  public async updateRequestFromClarification(
    id: string,
    patch: {
      transcription: string;
      extractedData: PendingStockRequest['extractedData'];
      operation: PendingStockRequest['operation'];
      status: StockRequestStatus;
      ambiguities: string[];
      clarificationMessageId: string;
      updatedAtIso: string;
    }
  ): Promise<PendingStockRequest | null> {
    return this.runSerialized(async () => {
      await this.ensureLoaded();
      const idx = this.state.requests.findIndex((r) => r.id === id);
      if (idx < 0) return null;
      const current = this.state.requests[idx];
      if (current.status !== 'NEEDS_CLARIFICATION') return null;

      const knownIds = new Set(current.clarificationMessageIds ?? []);
      knownIds.add(patch.clarificationMessageId);

      const updated: PendingStockRequest = {
        ...current,
        transcription: patch.transcription,
        extractedData: patch.extractedData,
        operation: patch.operation,
        status: patch.status,
        validationStatus: patch.extractedData.validationStatus,
        ambiguities: patch.ambiguities,
        clarificationMessageIds: Array.from(knownIds),
        updatedAtIso: patch.updatedAtIso,
      };
      this.state.requests[idx] = updated;
      await this.persist();
      return updated;
    });
  }

  public async createPendingRequestAtomic(
    request: PendingStockRequest
  ): Promise<CreatePendingRequestResult> {
    return this.runSerialized(async () => {
      await this.ensureLoaded();
      const existing = this.state.requests.find((r) => r.messageId === request.messageId);
      if (existing) {
        return { created: false, record: existing };
      }
      this.state.requests.unshift(request);
      await this.persist();
      return { created: true, record: request };
    });
  }

  public async listRequests(status?: StockRequestStatus): Promise<PendingStockRequest[]> {
    await this.ensureLoaded();
    if (!status) return [...this.state.requests];
    return this.state.requests.filter((r) => r.status === status);
  }

  public async updateRequestReview(
    id: string,
    patch: {
      status: 'APROVADA' | 'REJEITADA';
      reviewedByEmail: string;
      reviewNotes: string;
      linkedMovementId?: string;
    }
  ): Promise<PendingStockRequest | null> {
    return this.runSerialized(async () => {
      await this.ensureLoaded();
      const idx = this.state.requests.findIndex((r) => r.id === id);
      if (idx < 0) return null;
      const updated: PendingStockRequest = {
        ...this.state.requests[idx],
        status: patch.status,
        reviewedByEmail: patch.reviewedByEmail,
        reviewNotes: patch.reviewNotes,
        linkedMovementId: patch.linkedMovementId ?? this.state.requests[idx].linkedMovementId,
        updatedAtIso: new Date().toISOString(),
      };
      this.state.requests[idx] = updated;
      await this.persist();
      return updated;
    });
  }

  public async withRequestReviewLock<T>(
    id: string,
    handler: (
      current: PendingStockRequest
    ) => Promise<{ patch?: ReviewFinalizePatch; result: T }>
  ): Promise<T> {
    // Atomically acquire per-request review lock so concurrent approve/reject calls cannot double-execute
    const snapshot = await this.runSerialized(async () => {
      await this.ensureLoaded();
      const current = this.state.requests.find((r) => r.id === id);
      if (!current) {
        throw new RequestNotFoundError();
      }
      if (!REVIEWABLE_STATUSES.has(current.status)) {
        throw new DuplicateReviewError(
          `Solicitação já foi encerrada anteriormente com status ${current.status}.`
        );
      }
      if (this.activeReviewIds.has(id)) {
        throw new DuplicateReviewError(
          'Esta solicitação já está sendo processada por outra requisição administrativa.'
        );
      }
      this.activeReviewIds.add(id);
      return structuredClone(current);
    });

    try {
      const outcome = await handler(snapshot);

      if (outcome.patch) {
        const patch = outcome.patch;
        await this.runSerialized(async () => {
          await this.ensureLoaded();
          const idx = this.state.requests.findIndex((r) => r.id === id);
          if (idx < 0) {
            throw new RequestNotFoundError();
          }
          const current = this.state.requests[idx];
          if (!REVIEWABLE_STATUSES.has(current.status)) {
            throw new DuplicateReviewError(
              `Solicitação já foi encerrada com status ${current.status}.`
            );
          }

          this.state.requests[idx] = {
            ...current,
            status: patch.status,
            reviewedByUid: patch.reviewedByUid,
            reviewedByEmail: patch.reviewedByEmail,
            reviewedByName: patch.reviewedByName,
            reviewedAtIso: patch.reviewedAtIso,
            reviewNotes: patch.reviewNotes,
            approvedValues: patch.approvedValues ?? current.approvedValues,
            linkedMovementId: patch.linkedMovementId ?? current.linkedMovementId,
            linkedOrderId: patch.linkedOrderId ?? current.linkedOrderId,
            linkedOrderNumber: patch.linkedOrderNumber ?? current.linkedOrderNumber,
            linkedAuditId: patch.linkedAuditId ?? current.linkedAuditId,
            syncedToFirestore: patch.syncedToFirestore ?? current.syncedToFirestore,
            updatedAtIso: patch.reviewedAtIso,
          };

          // Keep synchronized catalog balance snapshot consistent after stock-mutating approval
          if (patch.approvedValues?.stockMutated) {
            const prodIdx = this.state.products.findIndex(
              (p) => p.id === patch.approvedValues!.productId
            );
            if (prodIdx >= 0 && typeof outcome.result === 'object' && outcome.result !== null) {
              const maybeNext = (outcome.result as {
                resultingStock?: { physicalStock: number; availableStock: number };
              }).resultingStock;
              if (maybeNext) {
                this.state.products[prodIdx] = {
                  ...this.state.products[prodIdx],
                  physicalStock: maybeNext.physicalStock,
                  availableStock: maybeNext.availableStock,
                };
              }
            }
          }

          await this.persist();
        });
      }

      return outcome.result;
    } finally {
      this.activeReviewIds.delete(id);
    }
  }

  public async appendAudit(entry: ServerAuditEntry): Promise<void> {
    return this.runSerialized(async () => {
      await this.ensureLoaded();
      this.state.audits.unshift(entry);
      if (this.state.audits.length > 500) {
        this.state.audits = this.state.audits.slice(0, 500);
      }
      await this.persist();
    });
  }

  public async listAudits(limit = 100): Promise<ServerAuditEntry[]> {
    await this.ensureLoaded();
    return this.state.audits.slice(0, limit);
  }

  public async recordUnknownSender(input: {
    messageId: string;
    provider?: string;
    sessionName?: string;
    senderPhoneE164?: string;
    wahaChatId?: string;
    channel: MessageChannelKind;
    previewText: string;
  }): Promise<UnknownSenderRecord> {
    return this.runSerialized(async () => {
      await this.ensureLoaded();
      const nowIso = new Date().toISOString();
      const existing = this.state.unknownSenders.find((u) => u.messageId === input.messageId);
      if (existing) {
        existing.occurrences += 1;
        await this.persist();
        return existing;
      }
      const record: UnknownSenderRecord = {
        id: `unk_${crypto.randomUUID()}`,
        messageId: input.messageId,
        provider: input.provider ?? 'whatsapp',
        sessionName: input.sessionName,
        senderPhoneE164: input.senderPhoneE164,
        senderPhoneMasked: input.senderPhoneE164
          ? maskE164Phone(input.senderPhoneE164)
          : undefined,
        wahaChatId: input.wahaChatId,
        channel: input.channel,
        previewText: sanitizePreviewText(input.previewText),
        receivedAtIso: nowIso,
        occurrences: 1,
      };
      this.state.unknownSenders.unshift(record);
      if (this.state.unknownSenders.length > 200) {
        this.state.unknownSenders = this.state.unknownSenders.slice(0, 200);
      }
      await this.persist();
      return record;
    });
  }

  public async listUnknownSenders(): Promise<UnknownSenderRecord[]> {
    await this.ensureLoaded();
    return [...this.state.unknownSenders];
  }
}

function sanitizePreviewText(text: string): string {
  return String(text ?? '').slice(0, 200);
}
