# Caravanas Pecuaria

Padrón de caravanas electrónicas (SENASA) del grupo Bulltrade / PEGSA, vinculado a WinCampo Web.

- `index.html` — app (GitHub Pages). Completar `SUPABASE_URL` y `SUPABASE_ANON_KEY` al inicio del `<script>`.
- `supabase/schema.sql` — esquema completo: correr en el SQL Editor del proyecto Supabase `caravanas-pecuaria`.
- `guias.js` — pestaña "Guías SIGSA" (pedidos de guías DT-e para cargar en SIGSA). Base: `supabase/patch_2026-12-09_guias_sigsa.sql`.
- `sync/guias_aviso.py` — aviso de pedidos de guía en la PC y en el celular (app ntfy): cartel "¿Hago la guía #N?" cuando se toca "Pedir guía" en el portal ("Sí, hacé la guía" copia el OK y abre el chat de guías de Claude), cartel cuando la guía queda emitida o frenada, sube al pedido los PDF de `Documentos\guias\<CUIT>\...` y cierra la ventana "Guardar como" de Chrome que queda colgada. Base: `supabase/patch_2026-12-10_guias_aviso.sql`.
  Desde el 14/12 (`supabase/patch_2026-12-14_guias_pedir.sql`): "Guardar pedido" deja un borrador; "Pedir guía" lo pasa a pendiente, pide a la PC abrir ARCA/SIGSA (lo mismo que "Abrir ARCA en la PC") y recién ahí salen el mail y el aviso. Instalar con `sync/INSTALAR_AVISO_GUIAS.bat`, probar con `sync/PROBAR_AVISO_GUIAS.bat`, sacar con `sync/QUITAR_AVISO_GUIAS.bat`.
- `supabase/functions/guias-aviso-mail/` — mail por cada pedido de guía nuevo, para que Claude consulte en el chat si genera la guía (no necesita la PC prendida). Base: `supabase/patch_2026-12-11_guias_mail.sql`. Instalación: `supabase/functions/guias-aviso-mail/INSTALAR.md`.
- `sync/sync_wincampo.py` — script de sincronización (corre en la PC de la oficina, tarea programada).
- `tools/` — utilidades de exploración de la API de WinCampo.
- `manga-app/` — app Android "Lector de Manga" (tablet + balanza XR5000); el APK lo compila GitHub Actions (`.github/workflows/manga-app.yml`) y queda en Releases. Instalación: `manga-app/INSTALAR.md`.

Diseño funcional: documento "Caravanas Pecuaria — Diseño funcional" en Claude.
