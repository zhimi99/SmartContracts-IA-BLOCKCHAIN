import type { Logger } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TareaPeriodica } from "../../../src/infrastructure/tareas/tarea-periodica.js";

const registro = () => ({ debug: vi.fn(), error: vi.fn() });

describe("tareas periódicas", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ejecuta la tarea en cada intervalo hasta detenerla", async () => {
    const tarea = vi.fn().mockResolvedValue(2);
    const log = registro();
    const periodica = new TareaPeriodica("vigilancia", 1_000, tarea, log as unknown as Logger);
    periodica.iniciar();
    periodica.iniciar();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(tarea).toHaveBeenCalledTimes(3);
    expect(log.debug).toHaveBeenCalledWith({ tarea: "vigilancia", resultado: 2 }, "tarea periódica");
    await periodica.detener();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(tarea).toHaveBeenCalledTimes(3);
  });

  it("no se solapa consigo misma y sigue después de un error", async () => {
    let terminar: () => void = () => {};
    const tarea = vi
      .fn()
      .mockImplementationOnce(() => new Promise<void>((resolver) => (terminar = resolver)))
      .mockRejectedValueOnce(new Error("sin conexión"))
      .mockResolvedValue(0);
    const log = registro();
    const periodica = new TareaPeriodica("vigilancia", 0, tarea, log as unknown as Logger);
    const primera = periodica.ejecutar();
    expect(periodica.ejecutar()).toBe(primera);
    terminar();
    await primera;
    await periodica.ejecutar();
    expect(log.error).toHaveBeenCalledWith({ tarea: "vigilancia", error: "sin conexión" }, "tarea fallida");
    await periodica.ejecutar();
    expect(tarea).toHaveBeenCalledTimes(3);
  });

  it("queda desactivada con un intervalo de 0", async () => {
    const tarea = vi.fn().mockResolvedValue(undefined);
    const periodica = new TareaPeriodica("vigilancia", 0, tarea, registro() as unknown as Logger);
    periodica.iniciar();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tarea).not.toHaveBeenCalled();
    await periodica.detener();
  });
});
