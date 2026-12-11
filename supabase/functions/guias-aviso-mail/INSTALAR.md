# Mail por cada pedido de guía nuevo

Cada pedido nuevo de la pestaña **Guías SIGSA** manda un mail con el pedido completo. Con ese mail Claude te consulta en el chat (celular o PC) si genera la guía. No hace falta la PC prendida. El aviso de la PC (`sync/guias_aviso.py`) sigue igual.

Se instala una sola vez, en este orden.

## 1. Cuenta de Resend (manda el mail)
1. Crear la cuenta en resend.com con la casilla que va a recibir los avisos.
2. En **API Keys**, crear una clave con permiso **Sending access** y copiarla.

Sin dominio propio, Resend manda desde `onboarding@resend.dev` y solo a la casilla de la cuenta. Para mandar a otras casillas hay que verificar un dominio en Resend y poner `AVISO_MAIL_DE`.

## 2. Base (Supabase › SQL Editor)
1. Correr `supabase/patch_2026-12-11_guias_mail.sql`.
2. Correr `select token from guias_aviso_mail_config;` y copiar el token.

## 3. Función (Supabase › Edge Functions)
1. **Deploy a new function › Via Editor**, nombre `guias-aviso-mail`, pegar el contenido de `index.ts` y **Deploy**.
2. En la configuración de la función, apagar **Verify JWT** (la protege el token).
3. En **Edge Functions › Secrets**, cargar:
   - `RESEND_API_KEY`: la clave del paso 1
   - `AVISO_MAIL_PARA`: la casilla que recibe los avisos
   - `AVISO_MAIL_TOKEN`: el token del paso 2

## 4. Probar
En el SQL Editor: `select guias_aviso_mail_probar();`. Llega un mail con asunto **[PRUEBA] Pedido de guía #0**. No se crea ningún pedido.

Si no llega: `select status_code, content from net._http_response order by id desc limit 5;` muestra lo que contestó la función.

## Mail con los PDF de la guía (agregado 11/12/2026)
Cuando se cargan PDF desde el portal ("Registrar resultado" o "Agregar PDF"), sale otro mail con los PDF adjuntos,
asunto **Guía Pecuaria, pedido #N · DT-e … · PDF**, a la misma casilla (`AVISO_MAIL_PARA`).
Instalación: correr `supabase/patch_2026-12-11_guias_pdf_mail.sql` y volver a hacer **Deploy** de `index.ts`.
No hace falta ningún secreto nuevo. Los PDF que sube el aviso de la PC no mandan este mail.

## Apagar
`update guias_aviso_mail_config set activo = false;` (se vuelve a prender con `true`).
