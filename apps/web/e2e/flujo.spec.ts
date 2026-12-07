import { expect, type Page, test } from "@playwright/test";

/** Entra al modo simulado con un rol, desde cero o cambiando de rol en la barra lateral. */
async function como(pagina: Page, rol: "Administrador" | "Arrendador" | "Arrendatario" | "Auditor") {
  const selector = pagina.getByLabel("Rol de gobernanza");
  if (await selector.isVisible().catch(() => false)) {
    await selector.selectOption({ label: rol });
  } else {
    await pagina.goto("/");
    await pagina.getByRole("heading", { name: "Ingresar" }).waitFor();
    // La demo en línea (VITE_DEMO=1) solo tiene el modo simulado y no muestra las pestañas.
    const simulado = pagina.getByRole("tab", { name: "Simulado" });
    if (await simulado.isVisible()) await simulado.click();
    await pagina.getByRole("button", { name: new RegExp(`Entrar como ${rol.toLowerCase()}`) }).click();
  }
  await expect(selector).toHaveValue(
    { Administrador: "ADMIN", Arrendador: "ARRENDADOR", Arrendatario: "ARRENDATARIO", Auditor: "AUDITOR" }[
      rol
    ],
  );
}

async function subir(pagina: Page, seccion: string, tipo: string, nombre: string) {
  const tarjeta = pagina.locator("section", { hasText: seccion });
  await tarjeta.getByRole("button", { name: "Subir documento" }).click();
  const dialogo = pagina.getByRole("dialog", { name: "Subir documento" });
  await dialogo.getByLabel("Tipo de documento").selectOption({ label: tipo });
  await dialogo.getByLabel("Archivo").setInputFiles({
    name: nombre,
    mimeType: "application/pdf",
    buffer: Buffer.from(`%PDF-1.7\n% ${nombre} ${Math.random()}\n%%EOF\n`),
  });
  await dialogo.getByRole("button", { name: "Subir y validar" }).click();
  await expect(dialogo).toBeHidden();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
});

test("recorre el arriendo de punta a punta con cada rol", async ({ page }) => {
  const inmueble = `bemani-e2e-${Date.now()}`;

  // Arrendador: crea el expediente, invita al arrendatario y sube sus documentos.
  await como(page, "Arrendador");
  await page.getByRole("link", { name: "Expedientes" }).first().click();
  await page.getByRole("button", { name: "Nuevo expediente" }).click();
  await page.getByLabel("Id del inmueble en la plataforma").fill(inmueble);
  await page.getByRole("button", { name: "Crear expediente" }).click();
  await expect(page.getByRole("heading", { name: inmueble })).toBeVisible();
  const urlExpediente = page.url();

  await page.getByRole("button", { name: "Invitar" }).click();
  const invitar = page.getByRole("dialog", { name: "Invitar una parte" });
  await invitar.getByLabel("Usuario de la plataforma").selectOption({ label: "arrendatario@bemani.local" });
  await invitar.getByRole("button", { name: "Invitar" }).click();
  await expect(page.getByText("Documentos del arrendatario")).toBeVisible();

  await subir(page, "Documentos del arrendador", "Cédula de identidad", "cedula.pdf");
  await subir(page, "Documentos del arrendador", "Certificado de propiedad", "certificado.pdf");
  await expect(page.getByText("Atestado on-chain")).toHaveCount(2);

  // Arrendatario: una cédula válida y un rol de pagos dudoso que va a revisión humana.
  await como(page, "Arrendatario");
  await page.goto(urlExpediente);
  await subir(page, "Documentos del arrendatario", "Cédula de identidad", "cedula.pdf");
  await subir(page, "Documentos del arrendatario", "Rol de pagos", "rol-dudoso.pdf");
  await expect(page.getByText("En revisión humana")).toBeVisible();

  // Administrador: ve el resultado de la IA y aprueba con su firma.
  await como(page, "Administrador");
  await page.goto(urlExpediente);
  await expect(page.getByText("Requiere revisión humana")).toBeVisible();
  await expect(page.getByText("El NER verificador no confirma el valor leído por el VLM")).toBeVisible();
  await page.getByRole("button", { name: "Resolver revisión" }).click();
  const revision = page.getByRole("dialog", { name: "Resolver revisión humana" });
  await revision.getByLabel("Motivo").fill("Ingreso confirmado con el empleador por teléfono");
  await revision.getByRole("button", { name: "Aprobar y atestar" }).click();
  await expect(page.getByText("Atestado on-chain")).toHaveCount(4);
  await expect(page.getByText("Aprobado", { exact: true })).toBeVisible();

  // Arrendador: genera el contrato; el oráculo lo registra on-chain.
  await como(page, "Arrendador");
  await page.goto(urlExpediente);
  await page.getByRole("button", { name: "Generar contrato" }).click();
  await expect(page.getByText("Contrato de arriendo")).toBeVisible();
  await expect(page.getByText("Validado on-chain").first()).toBeVisible();
  const urlContrato = page.url();

  for (const rol of ["Arrendador", "Arrendatario"] as const) {
    await como(page, rol);
    await page.goto(urlContrato);
    await page.getByLabel("Acepto los términos del contrato").check();
    await page.getByRole("button", { name: "Firmar contrato" }).click();
    await expect(page.locator("section", { hasText: "Firmas EIP-712" }).getByText(/^Firmó/)).toHaveCount(
      rol === "Arrendador" ? 1 : 2,
    );
  }
  await expect(page.getByText("Firmado por ambas partes")).toBeVisible();

  // Administrador: confirma la entrada en vigencia y activa el arriendo; la cadena es solo el registro (ADR 0030).
  await como(page, "Administrador");
  await page.goto(urlContrato);
  await expect(page.getByRole("button", { name: "Confirmar y activar" })).toBeVisible();
  await page.getByRole("button", { name: "Confirmar y activar" }).click();
  const activar = page.getByRole("dialog", { name: "Confirmar la entrada en vigencia" });
  await activar.getByLabel("Referencia del acta o de la entrega").fill("ACTA-E2E-0001");
  await activar.getByRole("button", { name: "Activar arriendo" }).click();
  await expect(page.getByRole("button", { name: "Terminar contrato" })).toBeVisible();
  await expect(page.getByText(/Registro inmutable del contrato aprobado/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Registrar pago" })).toHaveCount(0);

  // Arrendatario: no informa pagos; solicita la terminación y queda pendiente de aprobación.
  await como(page, "Arrendatario");
  await page.goto(urlContrato);
  await expect(page.getByRole("button", { name: "Informar pago" })).toHaveCount(0);
  await page.getByRole("button", { name: "Solicitar terminación" }).click();
  await page
    .getByRole("dialog", { name: "Terminar el contrato" })
    .getByRole("button", { name: "Terminar" })
    .click();
  await expect(page.getByText("Solicitudes pendientes")).toBeVisible();

  // Administrador: aprueba la solicitud y la cadena registra la terminación.
  await como(page, "Administrador");
  await page.goto(urlContrato);
  await page.getByRole("button", { name: "Decidir" }).click();
  const decidir = page.getByRole("dialog", { name: /Decidir/ });
  await decidir.getByLabel("Motivo").fill("Las partes acordaron terminar el arriendo");
  await decidir.getByRole("button", { name: "Aprobar" }).click();
  await expect(page.getByText("No hay acciones disponibles para su rol en este estado.")).toBeVisible();
  await expect(page.getByText("Terminación registrada")).toBeVisible();

  // Auditor: la bitácora completa enlaza cada evento con el anterior.
  await como(page, "Auditor");
  await page.getByRole("link", { name: "Auditoría" }).click();
  await expect(page.getByRole("heading", { name: "Bitácora de auditoría" })).toBeVisible();
  await expect(page.getByLabel("No enlaza con el evento anterior")).toHaveCount(0);
  await expect(page.getByLabel("Enlaza con el evento anterior").first()).toBeVisible();
});

test("publica un inmueble, recibe una postulación y decide con el puntaje BEMANI", async ({ page }) => {
  const titulo = `Departamento E2E ${Date.now()}`;

  // Arrendador (un encargado): publica el inmueble en el catálogo.
  await como(page, "Arrendador");
  await page.getByRole("link", { name: "Catálogo de arriendos" }).click();
  await expect(page.getByRole("heading", { name: "Mis inmuebles publicados" })).toBeVisible();
  await page.getByRole("button", { name: "Publicar inmueble" }).click();
  const publicar = page.getByRole("dialog", { name: "Publicar inmueble" });
  await publicar.getByLabel("Publica como").selectOption("ENCARGADO");
  await publicar.getByLabel("Inmobiliaria o encargado").fill("Administración Torre E2E");
  await publicar.getByLabel("Título").fill(titulo);
  await publicar.getByLabel("Descripción").fill("Dos habitaciones, balcón y parqueadero cubierto.");
  await publicar.getByLabel("Sector o torre").fill("BEMANI · Torre E2E");
  await publicar.getByLabel("Canon mensual (USD)").fill("420.00");
  await expect(publicar.getByLabel("Depósito (USD)")).toHaveCount(0);
  await publicar.getByRole("button", { name: "Publicar" }).click();
  await expect(page.getByRole("heading", { name: titulo })).toBeVisible();
  const urlInmueble = page.url();

  // Arrendatario: lo encuentra en el catálogo, postula y sube sus documentos; el rol de pagos queda en revisión.
  await como(page, "Arrendatario");
  await page.getByRole("link", { name: "Catálogo de arriendos" }).click();
  await page.getByRole("link", { name: new RegExp(titulo) }).click();
  await page.getByLabel("Nombre completo").fill("Arrendatario Demo");
  await page.getByLabel("Cédula o RUC").fill("0102030405");
  await page.getByLabel("Ingreso mensual neto (USD)").fill("1600.00");
  await page.getByRole("button", { name: "Enviar postulación" }).click();
  await expect(page.getByRole("heading", { name: "Mi postulación" })).toBeVisible();
  const urlPostulacion = page.url();
  await page.getByRole("button", { name: "Subir mis documentos" }).click();
  await subir(page, "Documentos del arrendatario", "Cédula de identidad", "cedula.pdf");
  await subir(page, "Documentos del arrendatario", "Rol de pagos", "rol-dudoso.pdf");
  await expect(page.getByText("En revisión humana")).toBeVisible();

  // Arrendador: ve al postulante con su puntaje, pero no puede aceptarlo sin documentos verificados.
  await como(page, "Arrendador");
  await page.goto(urlInmueble);
  const postulantes = page.locator("section", { hasText: "Personas que quieren arrendar" });
  await expect(postulantes.getByRole("meter", { name: "Puntaje BEMANI" })).toBeVisible();
  await postulantes.getByRole("link").first().click();
  await expect(page.getByText("Sugerencias para decidir")).toBeVisible();
  await expect(page.getByRole("button", { name: "Aceptar postulante" })).toBeDisabled();
  // El dueño abre el rol de pagos que subió el postulante (ADR 0029).
  await page.getByRole("button", { name: "Ver documento: Rol de pagos" }).click();
  const visor = page.getByRole("dialog", { name: "Rol de pagos" });
  // El PDF de prueba es mínimo: si pdf.js no lo dibuja, se abre con el visor del navegador.
  await expect(visor.locator('canvas, iframe[title="Archivo: Rol de pagos"]').first()).toBeVisible();
  await visor.getByRole("button", { name: "Cerrar" }).click();

  // Administrador: la IA no confirmó el rol de pagos; lo verifica a mano desde su cola.
  await como(page, "Administrador");
  await page.getByRole("link", { name: "Verificación manual" }).first().click();
  await expect(page.getByRole("heading", { name: "Verificación manual" })).toBeVisible();
  await page.getByRole("link", { name: new RegExp(titulo) }).click();
  await page.getByRole("button", { name: "Resolver revisión" }).click();
  const revision = page.getByRole("dialog", { name: "Resolver revisión humana" });
  // El administrador ve el archivo original junto a su decisión.
  await expect(revision.locator('canvas, iframe[title="Archivo: Rol de pagos"]').first()).toBeVisible();
  await revision.getByLabel("Motivo").fill("Ingreso confirmado con el empleador por teléfono");
  await revision.getByRole("button", { name: "Aprobar y atestar" }).click();
  await expect(page.getByText("Atestado on-chain")).toHaveCount(2);

  // Arrendador: con la verificación completa, acepta; el inmueble queda reservado.
  await como(page, "Arrendador");
  await page.goto(urlPostulacion);
  await expect(page.getByText("Verificado por un administrador")).toBeVisible();
  await page.getByRole("button", { name: "Aceptar postulante" }).click();
  await expect(page.getByText("Aceptada", { exact: true })).toBeVisible();
  await page.goto(urlInmueble);
  await expect(page.getByText(/Reservado para un postulante aceptado/)).toBeVisible();
});

test("el dueño del inmueble y el administrador ven los documentos del postulante", async ({ page }) => {
  await como(page, "Arrendador");
  await page.getByRole("link", { name: "Catálogo de arriendos" }).click();
  await page.getByText("Departamento de dos habitaciones con balcón").first().click();
  const postulantes = page.locator("section", { hasText: "Personas que quieren arrendar" });
  await postulantes.getByRole("link", { name: /Jorge/ }).click();
  await page.getByRole("button", { name: "Ver documento: Rol de pagos" }).click();
  // El espécimen sembrado es un PDF válido: pdf.js lo dibuja en un lienzo.
  const visor = page.getByRole("dialog", { name: "Rol de pagos" });
  await expect(visor.getByRole("img", { name: "Rol de pagos, página 1 de 1" })).toBeVisible();
  await visor.getByRole("button", { name: "Cerrar" }).click();

  // El auditor ve la postulación sin datos personales y sin abrir archivos.
  await como(page, "Auditor");
  await page.reload();
  await expect(page.getByText("Documentos del postulante")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Ver documento/ })).toHaveCount(0);

  // Administrador: desde la verificación manual, el archivo aparece junto a su decisión.
  await como(page, "Administrador");
  await page.getByRole("link", { name: "Verificación manual" }).first().click();
  await page.getByRole("link", { name: /Jorge/ }).click();
  await page.getByRole("button", { name: "Resolver revisión" }).click();
  const revision = page.getByRole("dialog", { name: "Resolver revisión humana" });
  await expect(revision.getByRole("img", { name: "Rol de pagos, página 1 de 1" })).toBeVisible();
});

test("verifica públicamente un documento atestado por su huella, sin sesión", async ({
  page,
  context,
  browser,
}) => {
  await como(page, "Administrador");
  await page.getByRole("link", { name: "Expedientes" }).first().click();
  await page.getByText("bemani-torre-b-204").click();
  // El QR de la cédula del arrendador: el resto de la prueba verifica ese tipo de documento.
  const arrendador = page.locator("section", { hasText: "Documentos del arrendador" });
  await arrendador
    .locator("li")
    .filter({ hasText: "Cédula de identidad" })
    .getByRole("button", { name: "QR" })
    .click();
  const qr = page.getByRole("dialog", { name: "QR de verificación pública" });
  await expect(qr.locator("svg title", { hasText: "QR de verificación" })).toHaveCount(1);
  const enlace = await qr.getByRole("link", { name: "Abrir la verificación" }).getAttribute("href");
  expect(enlace).toMatch(/\/gobernanza\/verificar\/0x[0-9a-f]{64}$/);

  // Una pestaña sin sesión: la verificación es pública.
  await page.getByLabel("Rol de gobernanza").waitFor();
  await page.evaluate(() => sessionStorage.clear());
  const publica = await context.newPage();
  await publica.goto(enlace ?? "/");
  await expect(publica.getByText("Documento auténtico")).toBeVisible();
  await expect(publica.getByText("Cédula de identidad")).toBeVisible();

  await publica.goto(`/gobernanza/verificar/0x${"0".repeat(64)}`);
  await expect(publica.getByText("Sin atestación válida")).toBeVisible();

  // Otro dispositivo (un navegador sin datos): el QR de un documento sembrado se verifica igual, porque su huella
  // es la misma en todos los navegadores.
  const otro = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const telefono = await otro.newPage();
  await telefono.goto(enlace ?? "/");
  await expect(telefono.getByText("Documento auténtico")).toBeVisible();
  await otro.close();
});

test("el motor IA simulado rechaza un documento adulterado y permite volver a subirlo", async ({ page }) => {
  await como(page, "Arrendador");
  await page.getByRole("link", { name: "Expedientes" }).first().click();
  await page.getByRole("button", { name: "Nuevo expediente" }).click();
  await page.getByLabel("Id del inmueble en la plataforma").fill(`bemani-fraude-${Date.now()}`);
  await page.getByRole("button", { name: "Crear expediente" }).click();
  await subir(page, "Documentos del arrendador", "Cédula de identidad", "cedula-fraude.pdf");
  await expect(page.getByText("El motor IA detectó indicios de manipulación del documento")).toBeVisible();
  await page.getByRole("button", { name: "Resultado IA" }).click();
  await expect(page.getByText("Rechazado por el motor IA")).toBeVisible();
  await expect(page.getByText("El dígito verificador de la cédula no es válido")).toBeVisible();
  await subir(page, "Documentos del arrendador", "Cédula de identidad", "cedula.pdf");
  await expect(page.getByText("Atestado on-chain")).toBeVisible();
});

test("muestra la evidencia de la tesis y comprueba la bitácora en vivo", async ({ page }) => {
  await como(page, "Auditor");
  await page.getByRole("link", { name: "Evidencia de la tesis" }).click();
  await expect(page.getByText(/10 eventos encadenados sin roturas, desde el primer evento/)).toBeVisible();
  for (const objetivo of ["Validación documental con IA", "Contratos inteligentes", "Oráculo, API Gateway"]) {
    await expect(page.getByRole("heading", { name: new RegExp(objetivo) })).toBeVisible();
  }
  await expect(page.getByText("Limitación reconocida")).toBeVisible();

  // Con un rol que solo ve sus propias acciones, la consola no afirma que la cadena esté completa.
  await como(page, "Arrendatario");
  await expect(page.getByText(/la cadena\s+completa no se puede comprobar/)).toBeVisible();
});

test("siembra un historial de prueba que no pasa de diez registros por listado", async ({ page }) => {
  await como(page, "Administrador");
  await page.getByRole("link", { name: "Expedientes" }).first().click();
  const inmuebles = [
    "bemani-casa-12",
    "bemani-torre-b-204",
    "bemani-torre-d-110",
    "bemani-torre-a-101",
    "bemani-torre-c-305",
    "bemani-torre-a-402",
  ];
  for (const inmueble of inmuebles) await expect(page.getByText(inmueble)).toBeVisible();
  await expect(page.getByText(/^bemani-/)).toHaveCount(inmuebles.length);

  // Sin el módulo de pagos (ADR 0030) el segundo arriendo está activo: la cadena registra el contrato, sin pagos.
  await page.getByText("bemani-torre-c-305").click();
  await page
    .getByRole("link", { name: /contrato/i })
    .first()
    .click();
  await expect(page.getByText("En vigencia, token emitido")).toBeVisible();
  await expect(page.getByText(/Registro inmutable del contrato aprobado/)).toBeVisible();
  await expect(page.getByText("En mora")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Calendario" })).toHaveCount(0);
  await expect(page.getByText("Depósito", { exact: true })).toHaveCount(0);

  // La bitácora trae diez hitos con fechas pasadas, encadenados desde el primero.
  await page.getByRole("link", { name: "Auditoría" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(10);
  await expect(page.getByText("contrato.terminado")).toBeVisible();
  await expect(page.getByLabel("No enlaza con el evento anterior")).toHaveCount(0);
});

test("monta el módulo dentro de una plataforma sin router y traduce los roles", async ({ page }) => {
  await como(page, "Administrador");
  await page.getByRole("link", { name: "Así se monta en BEMANI" }).click();
  const maqueta = page.getByRole("region", { name: "Maqueta de la plataforma anfitriona" });
  await maqueta.getByRole("button", { name: "Arriendos con IA" }).click();
  await maqueta.getByText("bemani-torre-a-101").click();
  await expect(maqueta.getByRole("heading", { name: "bemani-torre-a-101" })).toBeVisible();
  // La navegación interna del módulo no cambia la URL de la consola: usa su propio MemoryRouter.
  await expect(page).toHaveURL(/\/bemani$/);

  await maqueta.getByLabel("Usuario de la plataforma").selectOption("security");
  await expect(maqueta.getByText(/no tiene un rol de gobernanza/)).toBeVisible();
  await maqueta.getByLabel("Usuario de la plataforma").selectOption("tenant");
  await expect(maqueta.getByText("bemani-torre-a-101")).toBeVisible();
});
