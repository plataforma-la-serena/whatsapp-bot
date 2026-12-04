import type { FastifyBaseLogger } from "fastify";
import type { AppConfig } from "../config";
import type { ApiCentralService, DueFollowup } from "./api-central.service";
import type { WhatsAppService } from "./whatsapp.service";

const RETRY_AFTER_MS = 30 * 60 * 1000;

/** Texto que queda registrado en el panel; debe coincidir con la plantilla. */
export function renderFollowup(name: string | null | undefined): string {
  const greeting = name?.trim() || "de nuevo";
  return `Hola ${greeting}, te escribimos de Alquileres 4 Esquinas por tu consulta de alojamiento en La Serena. ¿Querés que te ayude a confirmar la reserva o preferís que te pase más opciones?`;
}

/**
 * Envía una plantilla de seguimiento cuando la ventana de 24 h ya se cerró y
 * el cliente quedó sin responder. Solo se manda una vez por conversación.
 */
export class FollowupService {
  private timer: NodeJS.Timeout | null = null;
  private initialTimer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly lastAttempt = new Map<string, number>();
  private readonly sent = new Set<string>();

  constructor(
    private readonly config: AppConfig,
    private readonly api: ApiCentralService,
    private readonly whatsapp: WhatsAppService,
    private readonly logger: FastifyBaseLogger,
  ) {}

  start(): void {
    if (!this.config.followupEnabled) {
      this.logger.info("seguimiento automático deshabilitado");
      return;
    }
    if (!this.config.followupTemplateName) {
      this.logger.warn(
        "seguimiento automático habilitado sin WHATSAPP_FOLLOWUP_TEMPLATE: no se enviará",
      );
      return;
    }
    if (this.whatsapp.mock) {
      this.logger.info(
        "seguimiento automático deshabilitado en modo mock de WhatsApp",
      );
      return;
    }

    this.logger.info(
      {
        template: this.config.followupTemplateName,
        afterHours: this.config.followupAfterHours,
        maxHours: this.config.followupMaxHours,
        intervalMs: this.config.followupIntervalMs,
      },
      "seguimiento automático activo",
    );

    this.initialTimer = setTimeout(() => void this.run(), 30_000);
    this.initialTimer.unref();
    this.timer = setInterval(
      () => void this.run(),
      this.config.followupIntervalMs,
    );
    this.timer.unref();
  }

  stop(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async run(now = new Date()): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;

    try {
      const due = await this.api.dueFollowups();
      for (const session of due) {
        await this.process(session, now);
      }
    } catch (error) {
      this.logger.error(
        { err: error },
        "no se pudieron consultar los seguimientos pendientes",
      );
    } finally {
      this.running = false;
    }
  }

  private async process(session: DueFollowup, now: Date): Promise<void> {
    if (session.phoneNumber === this.config.alertPhone) {
      return;
    }
    if (this.sent.has(session.id)) {
      return;
    }

    try {
      const window = await this.api.window(session.phoneNumber);
      if (window.open) {
        return;
      }
    } catch (error) {
      this.logger.warn(
        { err: error, phone: session.phoneNumber },
        "no se pudo verificar la ventana; se omite el seguimiento",
      );
      return;
    }

    const lastAttempt = this.lastAttempt.get(session.id) ?? 0;
    if (now.getTime() - lastAttempt < RETRY_AFTER_MS) {
      return;
    }
    this.lastAttempt.set(session.id, now.getTime());

    const greeting = session.customerName?.trim() || "de nuevo";
    const content = renderFollowup(session.customerName);

    try {
      await this.whatsapp.sendTemplate(
        session.phoneNumber,
        this.config.followupTemplateName,
        this.config.followupTemplateLang,
        [greeting],
      );
      this.sent.add(session.id);
      const result = await this.api.markFollowupSent(session.id, content);

      this.logger.info(
        {
          phone: session.phoneNumber,
          template: this.config.followupTemplateName,
          marked: result.sent,
        },
        result.sent
          ? "seguimiento automático enviado"
          : "seguimiento enviado pero la conversación ya estaba marcada",
      );
    } catch (error) {
      this.logger.error(
        { err: error, phone: session.phoneNumber },
        "no se pudo enviar el seguimiento automático",
      );
    }
  }
}
