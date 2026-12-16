/** Tema que o renderer aplicou, para as janelas que o main desenha sozinho. */
let theme: "dark" | "light" = "dark";
export const windowTheme = () => theme;
export const rememberWindowTheme = (next: "dark" | "light") => { theme = next === "light" ? "light" : "dark"; };
