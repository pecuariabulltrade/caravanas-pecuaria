// ============================================================
// guias-aviso-mail — Caravanas Pecuaria
// Manda un mail por cada pedido de guía nuevo (tabla guias_pedidos, pestaña Guías SIGSA).
// Con ese mail Claude te consulta en el chat (celular o PC) si genera la guía. No necesita la PC prendida.
// Lo llama el trigger de supabase/patch_2026-12-11_guias_mail.sql. Instalación: INSTALAR.md (en esta carpeta).
//
// Secretos (Supabase › Edge Functions › Secrets):
//   RESEND_API_KEY     clave de la cuenta de Resend que manda el mail
//   AVISO_MAIL_PARA    casilla que recibe el aviso (una o varias separadas por coma)
//   AVISO_MAIL_TOKEN   el mismo token que quedó en la tabla guias_aviso_mail_config
//   AVISO_MAIL_DE      opcional; por defecto "Caravanas Pecuaria <onboarding@resend.dev>"
// ============================================================

const PORTAL = "https://pecuariabulltrade.github.io/caravanas-pecuaria/";

type Pedido = Record<string, unknown>;

function fecha(d: unknown): string {
  if (!d) return "—";
  const [a, m, dd] = String(d).slice(0, 10).split("-");
  return dd && m && a ? `${dd}/${m}/${a}` : String(d);
}

function lista(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x)) : [];
}

function animales(v: unknown): string {
  if (!Array.isArray(v) || !v.length) return "—";
  return v.map((a: Record<string, unknown>) => `${a?.cantidad ?? "?"} ${a?.categoria ?? "?"}`).join(", ");
}

function ejemplo(): Pedido {
  return {
    id: 0, motivo: "Faena (4)", tipo: "Establecimiento a Frigorífico", tipo_cod: "EST-FRI",
    origen_codigo: "00.000.0.00000/00", origen_nombre: "PRUEBA", destino_codigo: "00.000.0.00000/00",
    destino_nombre: "PRUEBA", animales: [{ categoria: "Novillo", cantidad: 1 }], total: 1,
    fecha_carga: new Date().toISOString().slice(0, 10), transporte: "Camión", caravanas: [], precintos: [],
    creado_por: "prueba", observaciones: "Mail de prueba: no es un pedido real.",
  };
}

function armarMail(p: Pedido, prueba: boolean) {
  const car = lista(p.caravanas), pre = lista(p.precintos);
  const venc = p.fecha_vencimiento ?? (() => {
    const f = new Date(String(p.fecha_carga) + "T12:00:00Z");
    if (isNaN(f.getTime())) return null;
    f.setUTCDate(f.getUTCDate() + 4);
    return f.toISOString().slice(0, 10);
  })();
  const consig = p.consignatario_oncca ? `${p.consignatario_oncca} — ${p.consignatario_nombre ?? ""}` : "En blanco";
  const faena = p.faena_usuario ? `Sí, ONCCA ${p.oncca_usuario ?? "?"}` : "No";
  const asunto = `${prueba ? "[PRUEBA] " : ""}Pedido de guía #${p.id} · ${p.motivo} · ${p.total} animales · carga ${fecha(p.fecha_carga)}`;
  const texto = [
    ...(prueba ? ["MAIL DE PRUEBA: no es un pedido real.", ""] : []),
    `Entró el pedido de guía #${p.id} en la pestaña Guías SIGSA del portal Caravanas Pecuaria.`,
    "",
    `Origen / Destino: ${p.tipo} (${p.tipo_cod})`,
    `Motivo: ${p.motivo}`,
    `RENSPA de origen: ${p.origen_codigo} — ${p.origen_nombre}`,
    `Destino: ${p.destino_codigo} — ${p.destino_nombre}`,
    `Animales: ${animales(p.animales)} (total ${p.total})`,
    `Consignatario: ${consig}`,
    `Faena usuario: ${faena}`,
    `Fecha de carga: ${fecha(p.fecha_carga)} · Vencimiento: ${fecha(venc)}`,
    `Transporte: ${p.transporte}`,
    `Precintos (${pre.length}): ${pre.length ? pre.join(", ") : "—"}`,
    `Caravanas (${car.length}):`,
    car.length ? car.join("\n") : "—",
    "",
    `Observaciones: ${p.observaciones || "—"}`,
    `Cargado por: ${p.creado_por ?? "—"}`,
    "",
    `Ver el pedido en el portal: ${PORTAL}`,
  ].join("\n");
  return { asunto, texto };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Solo POST", { status: 405 });

  const token = Deno.env.get("AVISO_MAIL_TOKEN") ?? "";
  if (!token || req.headers.get("x-aviso-token") !== token) {
    return new Response("No autorizado", { status: 401 });
  }

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return new Response("JSON inválido", { status: 400 }); }

  const prueba = body?.prueba === true;
  const p = (prueba ? ejemplo() : body?.record) as Pedido | undefined;
  if (!p || p.id === undefined || p.id === null) return new Response("Falta el pedido", { status: 400 });
  if (!prueba && body?.type && body.type !== "INSERT") return new Response("Solo pedidos nuevos", { status: 200 });

  const key = Deno.env.get("RESEND_API_KEY");
  const para = (Deno.env.get("AVISO_MAIL_PARA") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!key || !para.length) return new Response("Faltan RESEND_API_KEY o AVISO_MAIL_PARA", { status: 500 });
  const de = Deno.env.get("AVISO_MAIL_DE") || "Caravanas Pecuaria <onboarding@resend.dev>";

  const { asunto, texto } = armarMail(p, prueba);
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: de, to: para, subject: asunto, text: texto }),
  });
  const detalle = await r.text();
  if (!r.ok) {
    console.error("Resend rechazó el mail", r.status, detalle);
    return new Response(`No se pudo mandar el mail (${r.status})`, { status: 502 });
  }
  return new Response(JSON.stringify({ ok: true, pedido: p.id, prueba }), {
    headers: { "Content-Type": "application/json" },
  });
});
