import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, MemoryRouter } from "react-router";
import { App } from "./App";
import { configuracion } from "./configuracion";
import { ProveedorSesion } from "./sesion/sesion";
import "./estilos.css";

const Enrutador = configuracion.enrutador === "memoria" ? MemoryRouter : BrowserRouter;
const raiz = document.getElementById("raiz");
if (!raiz) throw new Error("Falta el elemento #raiz");
createRoot(raiz).render(
  <StrictMode>
    <Enrutador>
      <ProveedorSesion>
        <App />
      </ProveedorSesion>
    </Enrutador>
  </StrictMode>,
);
