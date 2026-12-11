// Comportamentos pequenos do site público (o site funciona sem JS).
document.documentElement.classList.add("js");

// Revela as seções ao rolar
const io = "IntersectionObserver" in window
  ? new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add("is-in"); io?.unobserve(e.target); }
    }, { rootMargin: "0px 0px -8% 0px" })
  : null;
document.querySelectorAll("[data-reveal]").forEach((el) => (io ? io.observe(el) : el.classList.add("is-in")));

// Menu do celular: fecha ao escolher um link ou tocar fora
const menu = document.querySelector<HTMLDetailsElement>(".menu");
menu?.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest("a")) menu.open = false; });
document.addEventListener("click", (e) => { if (menu?.open && !menu.contains(e.target as Node)) menu.open = false; });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && menu?.open) { menu.open = false; menu.querySelector("summary")?.focus(); } });
