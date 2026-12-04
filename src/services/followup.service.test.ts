import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../config";
import type { ApiCentralService, DueFollowup } from "./api-central.service";
import { FollowupService, renderFollowup } from "./followup.service";
import type { WhatsAppService } from "./whatsapp.service";

function config() {
  return {
    ...loadConfig(),
    followupEnabled: true,
    followupTemplateName: "seguimiento_reserva",
    followupTemplateLang: "es",
    alertPhone: "5492614703862",
  };
}

function session(overrides: Partial<DueFollowup> = {}): DueFollowup {
  return {
    id: "s1",
    phoneNumber: "5492615555555",
    customerName: "Ana",
    lastUserMessageAt: "2026-12-02T12:00:00.000Z",
    wantsReservation: true,
    ...overrides,
  };
}

function setup(due: DueFollowup[] = [session()]) {
  const api = {
    dueFollowups: vi.fn().mockResolvedValue(due),
    window: vi.fn().mockResolvedValue({ open: false }),
    markFollowupSent: vi.fn().mockResolvedValue({ sent: true }),
  };
  const whatsapp = {
    mock: false,
    sendTemplate: vi.fn().mockResolvedValue(undefined),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const service = new FollowupService(
    config(),
    api as unknown as ApiCentralService,
    whatsapp as unknown as WhatsAppService,
    logger as never,
  );

  return { api, whatsapp, logger, service };
}

describe("renderFollowup", () => {
  it("saluda por el nombre cuando existe", () => {
    expect(renderFollowup("Ana")).toContain("Hola Ana,");
  });

  it("usa 'de nuevo' cuando no hay nombre", () => {
    expect(renderFollowup(null)).toContain("Hola de nuevo,");
  });
});

describe("FollowupService", () => {
  it("envía la plantilla y registra el seguimiento", async () => {
    const { api, whatsapp, service } = setup();

    await service.run(new Date("2026-12-03T13:00:00.000Z"));

    expect(whatsapp.sendTemplate).toHaveBeenCalledWith(
      "5492615555555",
      "seguimiento_reserva",
      "es",
      ["Ana"],
    );
    expect(api.markFollowupSent).toHaveBeenCalledWith(
      "s1",
      renderFollowup("Ana"),
    );
  });

  it("usa 'de nuevo' si el cliente no tiene nombre", async () => {
    const { whatsapp, service } = setup([session({ customerName: null })]);

    await service.run(new Date("2026-12-03T13:00:00.000Z"));

    expect(whatsapp.sendTemplate).toHaveBeenCalledWith(
      "5492615555555",
      "seguimiento_reserva",
      "es",
      ["de nuevo"],
    );
  });

  it("no envía si el cliente acaba de escribir y la ventana está abierta", async () => {
    const { api, whatsapp, service } = setup();
    api.window.mockResolvedValue({ open: true });

    await service.run(new Date("2026-12-03T13:00:00.000Z"));

    expect(whatsapp.sendTemplate).not.toHaveBeenCalled();
  });

  it("no envía si no puede verificar la ventana", async () => {
    const { api, whatsapp, service } = setup();
    api.window.mockRejectedValue(new Error("sin conexión"));

    await service.run(new Date("2026-12-03T13:00:00.000Z"));

    expect(whatsapp.sendTemplate).not.toHaveBeenCalled();
  });

  it("no envía al número de avisos del equipo", async () => {
    const { whatsapp, service } = setup([
      session({ phoneNumber: "5492614703862" }),
    ]);

    await service.run(new Date("2026-12-03T13:00:00.000Z"));

    expect(whatsapp.sendTemplate).not.toHaveBeenCalled();
  });

  it("no marca como enviado si la plantilla falla", async () => {
    const { api, whatsapp, service } = setup();
    whatsapp.sendTemplate.mockRejectedValue(new Error("Meta 400"));

    await service.run(new Date("2026-12-03T13:00:00.000Z"));

    expect(api.markFollowupSent).not.toHaveBeenCalled();
  });

  it("no repite el envío dentro de los 30 minutos", async () => {
    const { whatsapp, service } = setup();
    const now = new Date("2026-12-03T13:00:00.000Z");

    await service.run(now);
    await service.run(new Date(now.getTime() + 10 * 60 * 1000));

    expect(whatsapp.sendTemplate).toHaveBeenCalledTimes(1);
  });

  it("no hace nada si no hay conversaciones pendientes", async () => {
    const { whatsapp, api, service } = setup([]);

    await service.run(new Date("2026-12-03T13:00:00.000Z"));

    expect(whatsapp.sendTemplate).not.toHaveBeenCalled();
    expect(api.markFollowupSent).not.toHaveBeenCalled();
  });
});
