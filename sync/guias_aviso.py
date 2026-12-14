# -*- coding: utf-8 -*-
"""
guias_aviso.py — Caravanas Pecuaria
Aviso en la PC (y en el celular) de los pedidos de guía del portal (pestaña Guías SIGSA, tabla guias_pedidos).

Cada AVISO_SEG segundos (30):
  1. Guía pedida (el pedido pasó a "pendiente" con "Pedir guía" en el portal; los borradores no avisan). En ese
     momento la base ya le pidió a esta PC abrir ARCA/SIGSA (lo atiende el vigía). Suena, aparece un cartel arriba
     de todo con la pregunta "¿Hago la guía #N?" y llega el mismo push al celular (app ntfy). Botones del cartel:
       - "Sí, hacé la guía": copia al portapapeles el OK para Claude y abre SIEMPRE el mismo chat de guías
         (AVISO_CLAUDE_URL), así no se llena de chats nuevos. Ahí se pega (Ctrl+V) y se manda: Claude la carga
         con el skill sigsa-guias en el SIGSA que abrió el vigía y frena antes del pago.
       - Si no se quiere hacer, "Más tarde" (o anular el pedido en el portal).
       - "Ver en el portal", "Copiar pedido", "Más tarde" (si sigue pendiente vuelve a avisar a los AVISO_RECORDAR_MIN).
  2. Resultado: cuando un pedido pasa a "emitida" o "frenada" (lo registra el skill o una persona en el portal),
     otro cartel + push con el DT-e, o con el motivo y las caravanas que no anduvieron.
  3. PDF: sube al portal los PDF que el skill guarda en Documentos\\guias\\<CUIT>\\<dd-mm-aaaa> <número>\\
     (la carpeta tiene un pedido.txt con el número de pedido). Quedan en el pedido para descargar, con el CUIT.
  4. Cierra la ventana "Guardar como" de Chrome que queda colgada después de bajar un PDF de SIGSA (solo si lleva
     AVISO_CERRAR_GUARDAR_SEG abierta y hay una guía en carga o se guardó una hace poco).
Solo lee guias_pedidos, salvo las columnas archivos y cuit_sigsa cuando sube un PDF.

Se lanza solo con la tarea programada "CaravanasPecuaria_AvisoGuias" (INSTALAR_AVISO_GUIAS.bat): la tarea corre
cada 5 minutos y, si el aviso ya está abierto, sale sin hacer nada (una sola copia a la vez).

Variables en sync\\.env:
  SUPABASE_URL, SUPABASE_SERVICE_KEY   las mismas del sync (o AVISO_EMAIL y AVISO_CLAVE: un usuario del portal).
  AVISO_NTFY_TOPIC            canal de ntfy para el celular (si falta, se crea uno al azar y se agrega al .env).
                              AVISO_NTFY_TOPIC=no  para no mandar al celular.
Opcionales:
  AVISO_SEG=30, AVISO_RECORDAR_MIN=20 (0 = no recordar), AVISO_SONIDO=1
  AVISO_CLAUDE_URL            qué abre "Sí, hacé la guía" (por defecto el chat de guías del proyecto en claude.ai)
  AVISO_GUIAS_DIR             carpeta de las guías (por defecto Documentos\\guias)
  AVISO_CERRAR_GUARDAR_SEG=120  (0 = no cerrar la ventana "Guardar como")
  AVISO_NTFY_SERVER=https://ntfy.sh
Prueba: PROBAR_AVISO_GUIAS.bat muestra el cartel con el último pedido y manda un push de prueba.
"""
import json
import logging
import os
import re
import secrets
import socket
import sys
import time
import urllib.parse
import urllib.request
import webbrowser
from datetime import date, datetime, timezone
from pathlib import Path

import tkinter as tk

AQUI = Path(__file__).resolve().parent
ENV = AQUI / ".env"


def _leer_env(p):
    """Lee sync\\.env sin depender de python-dotenv."""
    if not p.exists():
        return
    for linea in p.read_text(encoding="utf-8-sig").splitlines():
        linea = linea.strip()
        if not linea or linea.startswith("#") or "=" not in linea:
            continue
        k, v = linea.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_leer_env(ENV)
SB_URL = os.environ.get("SUPABASE_URL", "https://xqcipsnyvnozkvehpzsk.supabase.co").rstrip("/")
SB_SERVICE = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()
SB_ANON = os.environ.get("SUPABASE_ANON_KEY", "sb_publishable_3KDY3ojS6VUHhQCUrfxKQg_JRUS7PMu").strip()  # la pública del portal
EMAIL = os.environ.get("AVISO_EMAIL", "").strip()
CLAVE = os.environ.get("AVISO_CLAVE", "").strip()
CADA_SEG = max(10, int(os.environ.get("AVISO_SEG", "30")))
RECORDAR_MIN = int(os.environ.get("AVISO_RECORDAR_MIN", "20"))
SONIDO = os.environ.get("AVISO_SONIDO", "1") != "0"
PORTAL = "https://pecuariabulltrade.github.io/caravanas-pecuaria/"
CLAUDE_URL = os.environ.get("AVISO_CLAUDE_URL", "").strip() or \
    ("https://claude.ai/code/project/chan_01J2Rpn6u7hkcjpZ6EbESJoj"
     "?thread=cmsg_01J2Rpn6u7hkcjpZ6EbESJoj34arWWwh7vm7xC9atg3Fyy")   # siempre el mismo chat de guías (no uno nuevo)
GUIAS_DIR = Path(os.environ.get("AVISO_GUIAS_DIR", "").strip() or (Path.home() / "Documents" / "guias"))
CERRAR_GUARDAR_SEG = int(os.environ.get("AVISO_CERRAR_GUARDAR_SEG", "120"))
NTFY_SERVER = os.environ.get("AVISO_NTFY_SERVER", "https://ntfy.sh").rstrip("/")
BUCKET = "guias-pdf"
ESTADO = AQUI / "guias_aviso_estado.json"
PUERTO_UNICO = 47631          # una sola copia: la segunda no puede abrir el puerto y sale
PRUEBA = "--prueba" in sys.argv
MI_MTIME = Path(__file__).stat().st_mtime   # si se reemplaza este archivo (versión nueva), sale y la tarea lo relanza

logging.basicConfig(filename=str(AQUI / "guias_aviso.log"), level=logging.INFO, encoding="utf-8",
                    format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("aviso")


def _topic_ntfy():
    """Canal de ntfy: el del .env, o uno nuevo al azar (difícil de adivinar) que se guarda en el .env."""
    t = os.environ.get("AVISO_NTFY_TOPIC", "").strip()
    if t:
        return "" if t.lower() == "no" else t
    t = "guias-pecuaria-" + secrets.token_hex(6)
    try:
        with open(ENV, "a", encoding="utf-8") as f:
            f.write(f"\n# Aviso de guias al celular: suscribirse a este canal en la app ntfy\nAVISO_NTFY_TOPIC={t}\n")
        log.info("Canal ntfy nuevo: %s", t)
    except Exception as ex:
        log.warning("No pude guardar el canal ntfy en %s: %s", ENV, ex)
    return t


NTFY_TOPIC = _topic_ntfy()


def push(titulo, texto, click=None, tags="cow"):
    """Notificación al celular por ntfy (solo un resumen corto, sin RENSPA ni caravanas)."""
    if not NTFY_TOPIC:
        return
    cuerpo = {"topic": NTFY_TOPIC, "title": titulo, "message": texto, "tags": [tags], "priority": 4,
              "click": click or CLAUDE_URL}
    try:
        req = urllib.request.Request(NTFY_SERVER, data=json.dumps(cuerpo).encode("utf-8"),
                                     headers={"Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=15).read()
    except Exception as ex:
        log.warning("No pude mandar el push al celular: %s", ex)


# ---------------------------------------------------------------- Supabase
class Supabase:
    def __init__(self):
        self.token = None
        self.vence = 0

    def _auth(self):
        if SB_SERVICE and not SB_SERVICE.endswith("PEGAR_ACA"):
            return {"apikey": SB_SERVICE, "Authorization": f"Bearer {SB_SERVICE}"}
        if not (EMAIL and CLAVE):
            raise RuntimeError("Falta SUPABASE_SERVICE_KEY (o AVISO_EMAIL / AVISO_CLAVE) en sync\\.env")
        if not self.token or time.time() > self.vence - 120:
            r = self._http("POST", f"{SB_URL}/auth/v1/token?grant_type=password", {"apikey": SB_ANON},
                           json.dumps({"email": EMAIL, "password": CLAVE}).encode())
            self.token, self.vence = r["access_token"], time.time() + int(r.get("expires_in", 3600))
        return {"apikey": SB_ANON, "Authorization": f"Bearer {self.token}"}

    @staticmethod
    def _http(metodo, url, headers, datos=None, tipo="application/json"):
        req = urllib.request.Request(url, data=datos, method=metodo, headers={**headers, "Content-Type": tipo})
        with urllib.request.urlopen(req, timeout=60) as r:
            t = r.read().decode("utf-8")
            return json.loads(t) if t.strip() else None

    def select(self, q):
        return self._http("GET", f"{SB_URL}/rest/v1/guias_pedidos?" + urllib.parse.urlencode(q), self._auth())

    def pendientes(self):
        return self.select({"select": "*", "estado": "eq.pendiente", "order": "id.desc", "limit": "50"})

    def resultados(self, desde):
        return self.select({"select": "*", "estado": "in.(emitida,frenada)", "resultado_en": f"gt.{desde}",
                            "order": "resultado_en.asc", "limit": "50"})

    def en_carga(self):
        return bool(self.select({"select": "id", "estado": "eq.en_carga", "limit": "1"}))

    def ultimo(self):
        r = self.select({"select": "*", "order": "id.desc", "limit": "1"})
        return r[0] if r else None

    def subir_pdf(self, pedido_id, archivo: Path, cuit):
        nombre_seguro = re.sub(r"[^A-Za-z0-9._-]+", "_", archivo.name)
        ruta = f"{pedido_id}/{nombre_seguro}"
        self._http("POST", f"{SB_URL}/storage/v1/object/{BUCKET}/{urllib.parse.quote(ruta)}",
                   {**self._auth(), "x-upsert": "true"}, archivo.read_bytes(), "application/pdf")
        r = self.select({"select": "id,archivos", "id": f"eq.{pedido_id}"})
        if not r:
            raise RuntimeError(f"El pedido #{pedido_id} no existe (¿se eliminó?)")
        archivos = [a for a in (r[0].get("archivos") or []) if a.get("ruta") != ruta]
        archivos.append({"nombre": archivo.name, "ruta": ruta, "subido": datetime.now(timezone.utc).isoformat()})
        cambios = {"archivos": archivos}
        if cuit:
            cambios["cuit_sigsa"] = cuit
        self._http("PATCH", f"{SB_URL}/rest/v1/guias_pedidos?id=eq.{pedido_id}",
                   {**self._auth(), "Prefer": "return=minimal"}, json.dumps(cambios).encode())


# ---------------------------------------------------------------- textos
def _fecha(s):
    try:
        return date.fromisoformat(str(s)[:10]).strftime("%d/%m/%Y")
    except Exception:
        return s or "-"


def _hora(s):
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).astimezone().strftime("%d/%m %H:%M")
    except Exception:
        return s or ""


def _animales(p):
    return ", ".join(f"{a.get('cantidad')} {a.get('categoria')}" for a in (p.get("animales") or [])) or "-"


def resumen(p):
    lineas = [
        f"Pedido #{p['id']} — {p.get('tipo') or p.get('tipo_cod')}",
        f"Motivo: {p.get('motivo')}",
        f"Origen: {p.get('origen_nombre')} ({p.get('origen_codigo')})",
        f"Destino: {p.get('destino_nombre')} ({p.get('destino_codigo')})",
        f"Animales: {_animales(p)} — total {p.get('total')}",
        f"Caravanas: {len(p.get('caravanas') or [])}   Fecha de carga: {_fecha(p.get('fecha_carga'))}",
    ]
    if p.get("consignatario_nombre"):
        lineas.append(f"Consignatario: {p['consignatario_nombre']} (ONCCA {p.get('consignatario_oncca')})")
    if p.get("observaciones"):
        lineas.append(f"Obs.: {p['observaciones']}")
    lineas.append(f"Pedido por {p.get('creado_por') or '-'} el {_hora(p.get('creado'))}")
    return "\n".join(lineas)


def resumen_resultado(p):
    if p["estado"] == "emitida":
        l = [f"Pedido #{p['id']}: guía EMITIDA", f"DT-e: {p.get('dte') or '-'}"]
        if p.get("predespacho"):
            l.append(f"Predespacho: {p['predespacho']}")
        if p.get("guia_provincial"):
            l.append(f"Guía provincial: {p['guia_provincial']}")
    else:
        l = [f"Pedido #{p['id']}: carga FRENADA"]
        rech = p.get("caravanas_rechazadas") or []
        if rech:
            l.append(f"Caravanas que no anduvieron ({len(rech)}), hay que cambiarlas en el portal:")
            l += rech[:15] + ([f"... y {len(rech) - 15} más"] if len(rech) > 15 else [])
    l.append(f"{_animales(p)} — {p.get('motivo')} — destino {p.get('destino_nombre')}")
    if p.get("nota_resultado"):
        l.append(f"Nota: {p['nota_resultado']}")
    l.append(f"Registrado por {p.get('resultado_por') or '-'} el {_hora(p.get('resultado_en'))}")
    return "\n".join(l)


def texto_claude(p):
    """Lo que se pega en el chat del proyecto: el skill lee el resto del pedido desde el portal."""
    return (f"Sí, hacé la guía #{p['id']} del portal (skill sigsa-guias): "
            f"{p.get('motivo')}, {_animales(p)}, {p.get('origen_nombre')} a {p.get('destino_nombre')}, "
            f"carga {_fecha(p.get('fecha_carga'))}. SIGSA ya se abrió en el Chrome del vigía. "
            "Frená antes del pago y esperá mi OK.")


# ---------------------------------------------------------------- estado guardado
def leer_estado():
    try:
        e = json.loads(ESTADO.read_text(encoding="utf-8"))
    except Exception:
        return None
    if "avisados" not in e:                        # formato de la primera versión: {id: epoch}
        e = {"avisados": e}
    e["avisados"] = {int(k): v for k, v in e.get("avisados", {}).items()}
    e.setdefault("desde", datetime.now(timezone.utc).isoformat())
    e.setdefault("resultados", [])
    e.setdefault("subidos", {})
    return e


def guardar_estado(e):
    try:
        datos = {**e, "avisados": {str(k): v for k, v in e["avisados"].items()}}
        ESTADO.write_text(json.dumps(datos), encoding="utf-8")
    except Exception as ex:
        log.warning("No pude guardar %s: %s", ESTADO, ex)


# ---------------------------------------------------------------- ventana "Guardar como" de Chrome (solo Windows)
class GuardarComo:
    TITULOS = ("Guardar como", "Save As", "Guardar archivo como")

    def __init__(self):
        self.vistas = {}       # hwnd -> epoch en que se vio por primera vez
        self.ok = sys.platform == "win32" and CERRAR_GUARDAR_SEG > 0

    def _ventanas_chrome(self):
        import ctypes
        from ctypes import wintypes
        u, k = ctypes.windll.user32, ctypes.windll.kernel32
        res = []

        def proceso(hwnd):
            pid = wintypes.DWORD()
            u.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            h = k.OpenProcess(0x1000, False, pid.value)          # PROCESS_QUERY_LIMITED_INFORMATION
            if not h:
                return ""
            try:
                buf, n = ctypes.create_unicode_buffer(520), wintypes.DWORD(520)
                return buf.value if k.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)) else ""
            finally:
                k.CloseHandle(h)

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def cada(hwnd, _):
            if not u.IsWindowVisible(hwnd):
                return True
            clase = ctypes.create_unicode_buffer(64)
            u.GetClassNameW(hwnd, clase, 64)
            if clase.value != "#32770":
                return True
            titulo = ctypes.create_unicode_buffer(256)
            u.GetWindowTextW(hwnd, titulo, 256)
            if titulo.value in self.TITULOS and proceso(hwnd).lower().endswith("chrome.exe"):
                res.append(hwnd)
            return True

        u.EnumWindows(cada, 0)
        return res

    def revisar(self, hay_guia_en_curso):
        if not self.ok:
            return
        try:
            import ctypes
            ahora, abiertas = time.time(), self._ventanas_chrome()
            self.vistas = {h: self.vistas.get(h, ahora) for h in abiertas}
            if not hay_guia_en_curso:
                return
            for h, desde in list(self.vistas.items()):
                if ahora - desde >= CERRAR_GUARDAR_SEG:
                    ctypes.windll.user32.PostMessageW(h, 0x0010, 0, 0)    # WM_CLOSE = Cancelar
                    log.info("Cerré una ventana 'Guardar como' de Chrome que llevaba %d s abierta", ahora - desde)
                    self.vistas.pop(h)
        except Exception as ex:
            log.warning("No pude revisar las ventanas 'Guardar como': %s", ex)


# ---------------------------------------------------------------- aviso
class Aviso:
    def __init__(self):
        self.root = tk.Tk()
        self.root.withdraw()
        self.sb = Supabase()
        self.abiertos = {}            # clave -> ventana
        e = leer_estado()
        self.primera = e is None
        self.e = e or {"avisados": {}, "resultados": [], "subidos": {},
                       "desde": datetime.now(timezone.utc).isoformat()}
        self.errores = 0
        self.guardar = GuardarComo()
        self.ultima_guia_guardada = 0

    def sonar(self):
        if not SONIDO:
            return
        try:
            import winsound
            for _ in range(2):
                winsound.MessageBeep(winsound.MB_ICONEXCLAMATION)
                time.sleep(0.35)
        except Exception:
            self.root.bell()

    def copiar(self, texto):
        self.root.clipboard_clear()
        self.root.clipboard_append(texto)
        self.root.update()

    def _ventana(self, clave, titulo, encabezado, cuerpo, color, botones):
        if clave in self.abiertos:
            try:
                self.abiertos[clave].lift()
                return
            except tk.TclError:
                pass
        w = tk.Toplevel(self.root)
        self.abiertos[clave] = w
        w.title(titulo)
        w.attributes("-topmost", True)
        w.configure(bg=color, padx=18, pady=14)
        w.resizable(False, False)
        tk.Label(w, text=encabezado, font=("Segoe UI", 16, "bold"), bg=color).pack(anchor="w")
        tk.Label(w, text=cuerpo, font=("Segoe UI", 11), bg=color, justify="left").pack(anchor="w", pady=(8, 12))
        fila = tk.Frame(w, bg=color)
        fila.pack(fill="x")

        def cerrar():
            self.abiertos.pop(clave, None)
            w.destroy()

        for i, (txt, fn, cierra) in enumerate(botones):
            def accion(fn=fn, cierra=cierra):
                fn()
                if cierra:
                    cerrar()
            opciones = {"font": ("Segoe UI", 11, "bold" if i == 0 else "normal"), "padx": 10, "pady": 4}
            if i == 0:
                opciones.update(bg="#1f6feb", fg="white")
            tk.Button(fila, text=txt, command=accion, **opciones).pack(side="left", padx=(0, 8))
        tk.Button(fila, text="Más tarde" if len(botones) > 1 else "Cerrar", command=cerrar,
                  font=("Segoe UI", 11), padx=10, pady=4).pack(side="right")
        w.protocol("WM_DELETE_WINDOW", cerrar)
        w.update_idletasks()
        x = w.winfo_screenwidth() - w.winfo_reqwidth() - 30
        y = 30 + 40 * (len(self.abiertos) - 1)
        w.geometry(f"+{max(0, x)}+{y}")
        w.lift()
        w.focus_force()
        self.sonar()

    def cartel_pedido(self, p, celular=True):
        texto = texto_claude(p)

        def claude():
            self.copiar(texto)
            webbrowser.open(CLAUDE_URL)
            log.info("Pedido #%s: OK para hacer la guía, abierto el chat de Claude (texto en el portapapeles)", p["id"])

        self._ventana(("p", p["id"]), f"¿Hago la guía #{p['id']}?", f"¿Hago la guía #{p['id']}?", resumen(p)
                      + "\n\nSIGSA se está abriendo en esta PC (Chrome del vigía)."
                      + "\n\"Sí, hacé la guía\" copia el OK y abre el chat de guías: pegalo (Ctrl+V) y mandalo.",
                      "#fff7e0", [("Sí, hacé la guía", claude, True),
                                  ("Ver en el portal", lambda: webbrowser.open(PORTAL), False),
                                  ("Copiar pedido", lambda: self.copiar(texto), False)])
        if celular:
            push(f"¿Hago la guía #{p['id']}?",
                 f"{p.get('motivo')} · {_animales(p)} · carga {_fecha(p.get('fecha_carga'))}. "
                 "SIGSA se está abriendo en la PC. Tocá para contestarle a Claude en el chat de guías.")

    def cartel_resultado(self, p):
        ok = p["estado"] == "emitida"
        self._ventana(("r", p["id"], p.get("resultado_en")), f"Pedido #{p['id']}: {'emitida' if ok else 'frenada'}",
                      "Guía emitida" if ok else "Guía frenada", resumen_resultado(p),
                      "#e6f6e6" if ok else "#fde8e8",
                      [("Ver en el portal", lambda: webbrowser.open(PORTAL), False)])
        rech = p.get("caravanas_rechazadas") or []
        if ok:
            push(f"Guía emitida · pedido #{p['id']}", f"DT-e {p.get('dte') or '-'} · {_animales(p)}",
                 click=PORTAL, tags="white_check_mark")
        else:
            push(f"Guía frenada · pedido #{p['id']}",
                 (f"{len(rech)} caravana(s) no anduvieron: hay que cambiarlas en el portal. " if rech else "")
                 + (p.get("nota_resultado") or ""), click=PORTAL, tags="warning")

    # -------- PDF de las guías (Documentos\guias\<CUIT>\<fecha> <número>\pedido.txt + *.pdf)
    def subir_pdfs(self):
        if not GUIAS_DIR.exists():
            return
        limite = time.time() - 30 * 86400
        subidos = self.e["subidos"]
        for txt in GUIAS_DIR.rglob("pedido.txt"):
            carpeta = txt.parent
            try:
                if carpeta.stat().st_mtime < limite:
                    continue
                m = re.search(r"\d+", txt.read_text(encoding="utf-8-sig", errors="ignore"))
                if not m:
                    continue
                pid = int(m.group())
                cuit = next((x.name for x in carpeta.parents if re.fullmatch(r"\d{11}", x.name)), None)
                for pdf in carpeta.glob("*.pdf"):
                    st = pdf.stat()
                    firma = f"{st.st_size}|{int(st.st_mtime)}"
                    if subidos.get(str(pdf)) == firma or time.time() - st.st_mtime < 20:
                        continue                       # ya subido, o todavía se está escribiendo
                    self.sb.subir_pdf(pid, pdf, cuit)
                    subidos[str(pdf)] = firma
                    self.ultima_guia_guardada = time.time()
                    log.info("PDF subido al pedido #%s: %s", pid, pdf)
            except Exception as ex:
                log.warning("No pude subir los PDF de %s: %s", carpeta, ex)

    def revisar(self):
        try:
            if Path(__file__).stat().st_mtime != MI_MTIME:
                log.info("Hay una versión nueva de guias_aviso.py: salgo y la tarea programada la relanza")
                self.root.quit()
                return
        except OSError:
            pass
        try:
            ahora = time.time()
            ps = self.sb.pendientes()
            self.errores = 0
            ids = {p["id"] for p in ps}
            av = self.e["avisados"]
            for i in [i for i in av if i not in ids]:          # ya no están pendientes
                av.pop(i)
                w = self.abiertos.pop(("p", i), None)
                if w:
                    try:
                        w.destroy()
                    except tk.TclError:
                        pass
            for p in sorted(ps, key=lambda x: x["id"]):
                ultimo = av.get(p["id"])
                if self.primera:
                    av[p["id"]] = ahora        # al instalar: no avisa los que ya estaban
                    continue
                if ultimo is None or (RECORDAR_MIN > 0 and ahora - ultimo >= RECORDAR_MIN * 60
                                      and ("p", p["id"]) not in self.abiertos):
                    log.info("Aviso pedido #%s (%s)", p["id"], "nuevo" if ultimo is None else "recordatorio")
                    av[p["id"]] = ahora
                    self.cartel_pedido(p, celular=ultimo is None)
            self.primera = False

            vistos = set(self.e["resultados"])
            for p in self.sb.resultados(self.e["desde"]):
                clave = f"{p['id']}|{p.get('resultado_en')}"
                if clave not in vistos:
                    log.info("Resultado pedido #%s: %s", p["id"], p["estado"])
                    self.cartel_resultado(p)
                    vistos.add(clave)
            self.e["resultados"] = sorted(vistos)[-200:]

            self.subir_pdfs()
            en_curso = (time.time() - self.ultima_guia_guardada < 900) or (self.guardar.ok and self.sb.en_carga())
            self.guardar.revisar(en_curso)
            guardar_estado(self.e)
        except Exception as ex:
            self.errores += 1
            if self.errores in (1, 10) or self.errores % 60 == 0:
                log.warning("No pude consultar los pedidos (%s seguidas): %s", self.errores, ex)
        self.root.after(CADA_SEG * 1000, self.revisar)

    def correr(self):
        log.info("Aviso de guías iniciado (cada %s s, celular: %s)", CADA_SEG, NTFY_TOPIC or "no")
        self.root.after(500, self.revisar)
        self.root.mainloop()

    def prueba(self):
        p = self.sb.ultimo()
        if not p:
            print("No hay pedidos en guias_pedidos todavía.")
            return
        print(f"Canal del celular (app ntfy): {NTFY_TOPIC or 'desactivado'}")
        self.cartel_pedido(p)
        if p["estado"] in ("emitida", "frenada"):
            self.cartel_resultado(p)

        def vigilar():
            if not self.abiertos:
                self.root.quit()
            self.root.after(500, vigilar)
        self.root.after(500, vigilar)
        self.root.mainloop()


def main():
    if "--canal" in sys.argv:
        print(NTFY_TOPIC or "(desactivado: AVISO_NTFY_TOPIC=no)")
        return
    if PRUEBA:
        Aviso().prueba()
        return
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", PUERTO_UNICO))
    except OSError:
        return            # ya está corriendo
    Aviso().correr()


if __name__ == "__main__":
    main()
