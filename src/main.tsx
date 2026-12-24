import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@mantine/core/styles.css";
import "./styles.css";
import { LocaleProvider } from "./i18n";
import { App } from "./App";

async function bootstrap() {
  if (import.meta.env.VITE_DEMO_MODE === "true") {
    const { installDemoApi } = await import("./demo/demoApi");
    installDemoApi();
  }

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <LocaleProvider>
        <App />
      </LocaleProvider>
    </StrictMode>
  );
}

bootstrap();
