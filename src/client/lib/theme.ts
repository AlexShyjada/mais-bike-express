import { useSyncExternalStore } from "react";

/** Preferência de tema do aparelho. "system" segue o celular/computador. */
export type ThemePref = "system" | "light" | "dark";

const KEY = "maisbike:theme";
const dark = () => matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

/** Aplica no <html data-theme> e na cor da barra do navegador/PWA (mesma regra do script em index.html). */
function apply() {
  const pref = getThemePref();
  const isDark = pref === "dark" || (pref === "system" && dark().matches);
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  document.querySelector<HTMLMetaElement>("meta[name=theme-color]")?.setAttribute("content", isDark ? "#121212" : "#ffffff");
}

export function setThemePref(pref: ThemePref) {
  try {
    if (pref === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch { /* modo privado: vale só nesta visita */ }
  apply();
  listeners.forEach((l) => l());
}

// Em "Sistema", acompanha a troca do aparelho na hora; outras abas acompanham a escolha
if (typeof window !== "undefined") {
  dark().addEventListener("change", () => getThemePref() === "system" && apply());
  addEventListener("storage", (e) => { if (e.key === KEY) { apply(); listeners.forEach((l) => l()); } });
}

export function useThemePref() {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    getThemePref,
  );
}
