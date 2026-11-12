# ADR 0028: Catálogo de arriendos, postulaciones y puntaje BEMANI explicable

- Estado: Aceptada
- Fecha: 2026-11-12
- Relacionada con: la [ADR 0005](0005-datos-personales-fuera-de-la-cadena.md) (datos personales), la [ADR 0015](0015-revision-humana-y-revocacion.md) (revisión humana firmada), la [ADR 0018](0018-custodia-cifrado-y-huella.md) (cifrado por expediente) y la [ADR 0025](0025-modulo-react-montable-y-consola.md) (módulo React y modo simulado)

## Contexto

Hasta la 0.16.0 el flujo empezaba con un expediente que el arrendador creaba para un inmueble que ya tenía en la plataforma, y al que invitaba a un arrendatario que ya conocía. Faltaba el paso anterior, el que BEMANI resuelve hoy a mano:

1. Un dueño, una inmobiliaria o un encargado publica uno o varios departamentos o casas en arriendo.
2. Los arrendatarios revisan qué hay disponible y postulan a uno, con sus datos y sus documentos.
3. La IA valida los documentos. Si no los confirma, un administrador los verifica manualmente.
4. El arrendador ve la lista de postulantes y, para cada uno, un puntaje y sugerencias que lo ayuden a decidir.

## Decisión

1. **Dos agregados nuevos en la API: `Inmueble` y `Postulacion`.**
   - `Inmueble` es la publicación del catálogo: tipo (departamento, casa o suite), sector, canon, depósito, características, fecha de disponibilidad y quién publica (`PROPIETARIO`, `INMOBILIARIA` o `ENCARGADO`, con el nombre comercial opcional). Estados: `PUBLICADO`, `PAUSADO` y `RESERVADO`.
   - `Postulacion` une a un arrendatario con un inmueble. Estados: `ENVIADA`, `ACEPTADA`, `RECHAZADA` y `RETIRADA`. Un postulante tiene a lo sumo una postulación viva por inmueble (índice único parcial en PostgreSQL).
   - Solo un `ARRENDADOR` publica. El catálogo público muestra a todos los roles los inmuebles `PUBLICADO`; el arrendador además ve los suyos en cualquier estado.
2. **Postular crea el expediente.** La postulación abre un expediente para el inmueble con el postulante como `ARRENDATARIO`. Ahí sube su cédula y su rol de pagos, y la IA los valida igual que antes. Nada del flujo de documentos, validación, atestación y contrato cambia: el catálogo se apoya en él.
   - Al **aceptar**, el arrendador entra al expediente como `ARRENDADOR`, el inmueble pasa a `RESERVADO` y las demás postulaciones `ENVIADA` se rechazan con sus expedientes. Desde ahí sigue el flujo existente: contrato, firmas, depósito y pagos.
   - Al **rechazar**, el expediente queda `RECHAZADO`; al **retirar**, `CERRADO`.
   - Solo se acepta con la **verificación documental completa**: los documentos obligatorios del arrendatario atestados, por la IA o por un administrador en la revisión humana (ADR 0015). Es la única regla que bloquea.
3. **Verificación manual del administrador.** No hay flujo nuevo: el documento que la IA no confirma queda en `REVISION_HUMANA` y el administrador decide con su firma, como en la ADR 0015. Lo nuevo es la cola «Verificación manual» en el módulo React, que lista los expedientes con documentos por verificar y dice a qué postulación pertenecen.
4. **Puntaje BEMANI `bemani-1`, explicable y determinista.** Suma cinco componentes, de 0 a 100, y cada uno trae su explicación:

   | Componente | Máximo | Qué mide |
   | --- | ---: | --- |
   | Documentos | 35 | Obligatorios verificados (entero) o en curso o en revisión (40 %) |
   | Capacidad de pago | 30 | Canon sobre ingreso: hasta 30 % suma todo, hasta 40 % la mitad, hasta 50 % un sexto, más de 50 % nada. Sin rol de pagos verificado, el ingreso declarado vale el 70 %. Si el declarado difiere más de 15 % del verificado, se usa el menor |
   | Historial en BEMANI | 15 | Contratos previos como arrendatario: resta por mora, deuda y pagos con multa. Sin historial, 7,5 |
   | Confianza de la IA | 10 | Promedio del score de la IA en los obligatorios |
   | Ajuste al inmueble | 10 | Ocupantes dentro de la capacidad, mascotas admitidas y fecha de ingreso cercana a la disponibilidad |

   - Nivel: `ALTO` desde 75 («Recomendado»), `MEDIO` desde 50 («Con garantías») y `BAJO`.
   - Tres alertas dejan el puntaje en 49 como máximo, porque no se compensan con lo demás: un documento rechazado o revocado, un canon de más de la mitad del ingreso y un contrato en mora dentro de BEMANI.
   - Las sugerencias salen de las mismas reglas y se ordenan por importancia: riesgos, acciones, advertencias y puntos a favor.
   - Se calcula al leer la postulación con una función pura del dominio. No se guarda, así que siempre refleja el estado actual de los documentos.
5. **Datos personales y minimización.**
   - El nombre, el ingreso y el mensaje del postulante se guardan cifrados con la clave del expediente (ADR 0018). El nombre y la cédula declarados se guardan también como datos de la parte, para que la IA los compare con la cédula.
   - El arrendador ve el nombre, el puntaje y la relación canon/ingreso, pero no el ingreso. El auditor no ve el nombre ni el mensaje.
   - El ingreso verificado se lee del campo `ingresoNeto` que la IA extrae del rol de pagos.
   - Nada de esto llega a la cadena (ADR 0005). El catálogo no tiene datos de personas.
6. **El puntaje apoya, no decide.** La pantalla muestra siempre que la decisión es del arrendador. Ningún puntaje acepta, rechaza ni oculta a un postulante (LOPDP, art. 20, sobre decisiones automatizadas).
7. **El simulador usa el mismo puntaje.** La consola en modo simulado importa la función de `apps/api/src/domain/puntaje.ts` en lugar de copiarla. La demo muestra así el algoritmo que corre en el servidor.

## Alternativas descartadas

- **Un modelo de aprendizaje automático para el puntaje.** No hay datos históricos de arriendos en BEMANI para entrenarlo, y un modelo opaco no se puede explicar al postulante ni al tribunal. Una vez que haya historial, un modelo entrenado puede proponer los pesos y el puntaje seguirá explicable.
- **Guardar el puntaje.** Quedaría desactualizado cada vez que la IA o el administrador cambian un documento. Calcularlo al leer cuesta poco y siempre coincide con el expediente.
- **Mostrar el ingreso al arrendador.** La relación canon/ingreso basta para decidir y expone menos (principio de minimización de la LOPDP).
- **Que el puntaje bloquee postulaciones.** Sería una decisión automatizada con efecto sobre la persona. La única regla que bloquea es documental y la puede levantar un administrador.

## Consecuencias

- La API suma nueve operaciones (`/v1/inmuebles` y `/v1/postulaciones`), dos tablas y una migración. El SDK y el módulo React las usan.
- El módulo React suma cinco pantallas: catálogo, ficha del inmueble con el formulario para postular, lista de postulaciones, detalle con el puntaje y verificación manual.
- La consola en modo simulado siembra siete inmuebles de cuatro arrendadores y cuatro postulaciones con desenlaces distintos. Ningún listado pasa de diez registros. La clave del `localStorage` pasa a `gobernanza.simulador.v4`.
- Cambiar los pesos o las reglas cambia la versión del puntaje (`bemani-2`), que viaja en cada respuesta.
