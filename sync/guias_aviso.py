# -*- coding: utf-8 -*-
"""
guias_aviso.py — Caravanas Pecuaria
Avisa en la PC cuando entra un pedido de guía nuevo desde el portal (pestaña Guías SIGSA, tabla guias_pedidos,
estado "pendiente").

Cada AVISO_SEG segundos (30) pregunta a Supabase por los pedidos pendientes. Por cada pedido que todavía no avisó:
  - suena un aviso y aparece un cartel arriba de todas las ventanas con el resumen del pedido;
  - "Cargar con Claude" abre Claude Desktop con un chat nuevo y el pedido ya escrito para el skill sigsa-guias
    (queda en el cuadro de texto: se revisa y se manda con Enter). El mismo texto queda copiado al portapapeles;
  - "Ver en el portal" abre la pestaña Guías SIGSA;
  - "Más tarde" cierra el cartel; si en AVISO_RECORDAR_MIN minutos (20) el pedido sigue pendiente, vuelve a avisar.
Los pedidos ya avisados se guardan en guias_aviso_estado.json (no se repiten al reiniciar la PC).
Solo lee guias_pedidos: no cambia nada en la base.

Se lanza solo con la tarea programada "CaravanasPecuaria_AvisoGuias" (INSTALAR_AVISO_GUIAS.bat): la tarea corre
cada 5 minutos y, si el aviso ya está abierto, sale sin hacer nada (una sola copia a la vez).

Variables en sync\\.env (las mismas del sync):
  SUPABASE_URL, SUPABASE_SERVICE_KEY   alcanza con eso.
  En una PC sin la clave secreta, en su lugar: AVISO_EMAIL y AVISO_CLAVE (un usuario del portal).
Opcionales:
  AVISO_SEG=30                cada cuántos segundos consulta
  AVISO_RECORDAR_MIN=20       vuelve a avisar un pedido que sigue pendiente (0 = no recordar)
  AVISO_SONIDO=1              0 para que no suene
Prueba: PROBAR_AVISO_GUIAS.bat muestra el cartel con el último pedido, aunque ya se haya avisado.
"""
import json
import logging
import os
import socket
import sys
import time
import urllib.parse
import urllib.request
import webbrowser
from datetime import date, datetime
from pathlib import Path

import tkinter as tk

AQUI = Path(__file__).resolve().parent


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


_leer_env(AQUI / ".env")
SB_URL = os.environ.get("SUPABASE_URL", "https://xqcipsnyvnozkvehpzsk.supabase.co").rstrip("/")
SB_SERVICE = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()
SB_ANON = os.environ.get("SUPABASE_ANON_KEY", "sb_publishable_3KDY3ojS6VUHhQCUrfxKQg_JRUS7PMu").strip()  # la pública del portal
EMAIL = os.environ.get("AVISO_EMAIL", "").strip()
CLAVE = os.environ.get("AVISO_CLAVE", "").strip()
CADA_SEG = max(10, int(os.environ.get("AVISO_SEG", "30")))
RECORDAR_MIN = int(os.environ.get("AVISO_RECORDAR_MIN", "20"))
SONIDO = os.environ.get("AVISO_SONIDO", "1") != "0"
PORTAL = "https://pecuariabulltrade.github.io/caravanas-pecuaria/"
ESTADO = AQUI / "guias_aviso_estado.json"
PUERTO_UNICO = 47631          # una sola copia: la segunda no puede abrir el puerto y sale
PRUEBA = "--prueba" in sys.argv

logging.basicConfig(filename=str(AQUI / "guias_aviso.log"), level=logging.INFO, encoding="utf-8",
                    format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("aviso")


# ---------------------------------------------------------------- Supabase (solo lectura)
class Supabase:
    def __init__(self):
        self.token = None
        self.vence = 0

    def _clave(self):
        if SB_SERVICE and not SB_SERVICE.endswith("PEGAR_ACA"):
            return SB_SERVICE, SB_SERVICE
        if not (EMAIL and CLAVE):
            raise RuntimeError("Falta SUPABASE_SERVICE_KEY (o AVISO_EMAIL / AVISO_CLAVE) en sync\\.env")
        if not self.token or time.time() > self.vence - 120:
            r = self._http(f"{SB_URL}/auth/v1/token?grant_type=password", {"apikey": SB_ANON},
                           {"email": EMAIL, "password": CLAVE})
            self.token, self.vence = r["access_token"], time.time() + int(r.get("expires_in", 3600))
        return SB_ANON, self.token

    @staticmethod
    def _http(url, headers, cuerpo=None):
        datos = json.dumps(cuerpo).encode() if cuerpo is not None else None
        req = urllib.request.Request(url, data=datos, headers={**headers, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode("utf-8"))

    def pedidos(self, solo_pendientes=True, limite=50):
        apikey, bearer = self._clave()
        q = {"select": "*", "order": "id.desc", "limit": str(limite)}
        if solo_pendientes:
            q["estado"] = "eq.pendiente"
        url = f"{SB_URL}/rest/v1/guias_pedidos?" + urllib.parse.urlencode(q)
        return self._http(url, {"apikey": apikey, "Authorization": f"Bearer {bearer}"})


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


def prompt_claude(p):
    """Texto que queda escrito en Claude para el skill sigsa-guias (máx. ~14.000 caracteres en el link)."""
    cab = [
        f"Usá el skill sigsa-guias para cargar en SIGSA el pedido de guía #{p['id']} del portal Caravanas Pecuaria "
        f"({PORTAL}, pestaña Guías SIGSA).",
        "Antes de empezar, en el portal tocá \"Tomar pedido\" (queda En carga). Al terminar registrá ahí el resultado "
        "(emitida o frenada, con predespacho, DT-e y guía provincial si los hay).",
        "",
        f"Tipo: {p.get('tipo')} ({p.get('tipo_cod')})",
        f"Motivo: {p.get('motivo')}",
        f"Origen: {p.get('origen_nombre')} — RENSPA {p.get('origen_codigo')}",
        f"Destino: {p.get('destino_nombre')} — RENSPA {p.get('destino_codigo')}",
        f"Animales: {_animales(p)} (total {p.get('total')})",
        f"Fecha de carga: {_fecha(p.get('fecha_carga'))}   Transporte: {p.get('transporte')}",
    ]
    if p.get("consignatario_nombre"):
        cab.append(f"Consignatario: {p['consignatario_nombre']} — ONCCA {p.get('consignatario_oncca')}")
    if p.get("faena_usuario"):
        cab.append(f"Faena por usuario: sí — ONCCA {p.get('oncca_usuario') or '-'}")
    if p.get("precintos"):
        cab.append("Precintos: " + ", ".join(p["precintos"]))
    if p.get("observaciones"):
        cab.append(f"Observaciones: {p['observaciones']}")
    txt = "\n".join(cab)
    car = p.get("caravanas") or []
    if car:
        lista = f"\n\nCaravanas ({len(car)}):\n" + "\n".join(car)
        if len(txt) + len(lista) < 12000:
            txt += lista
        else:
            txt += f"\n\nCaravanas: {len(car)} (son muchas para este mensaje: tomalas del pedido en el portal)."
    return txt


# ---------------------------------------------------------------- estado (pedidos ya avisados)
def leer_estado():
    try:
        return {int(k): v for k, v in json.loads(ESTADO.read_text(encoding="utf-8")).items()}
    except Exception:
        return None


def guardar_estado(e):
    try:
        ESTADO.write_text(json.dumps({str(k): v for k, v in e.items()}), encoding="utf-8")
    except Exception as ex:
        log.warning("No pude guardar %s: %s", ESTADO, ex)


# ---------------------------------------------------------------- cartel
class Aviso:
    def __init__(self):
        self.root = tk.Tk()
        self.root.withdraw()
        self.sb = Supabase()
        self.abiertos = {}            # id -> ventana
        e = leer_estado()
        self.primera = e is None
        self.avisados = e or {}       # id -> epoch del último aviso
        self.errores = 0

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

    def cartel(self, p):
        if p["id"] in self.abiertos:
            try:
                self.abiertos[p["id"]].lift()
                return
            except tk.TclError:
                pass
        w = tk.Toplevel(self.root)
        self.abiertos[p["id"]] = w
        w.title(f"Pedido de guía #{p['id']}")
        w.attributes("-topmost", True)
        w.configure(bg="#fff7e0", padx=18, pady=14)
        w.resizable(False, False)
        tk.Label(w, text="Se pidió una guía", font=("Segoe UI", 16, "bold"), bg="#fff7e0", fg="#7a4b00").pack(anchor="w")
        tk.Label(w, text=resumen(p), font=("Segoe UI", 11), bg="#fff7e0", justify="left").pack(anchor="w", pady=(8, 12))
        fila = tk.Frame(w, bg="#fff7e0")
        fila.pack(fill="x")
        texto = prompt_claude(p)

        def cerrar():
            self.abiertos.pop(p["id"], None)
            w.destroy()

        def claude():
            self.copiar(texto)
            url = "claude://claude.ai/new?q=" + urllib.parse.quote(texto, safe="")
            try:
                os.startfile(url)
            except Exception as ex:          # sin Claude Desktop: se abre en el navegador
                log.warning("claude:// no abrió (%s); abro claude.ai", ex)
                webbrowser.open("https://claude.ai/new?q=" + urllib.parse.quote(texto, safe=""))
            log.info("Pedido #%s: abierto en Claude", p["id"])
            cerrar()

        def portal():
            webbrowser.open(PORTAL)

        tk.Button(fila, text="Cargar con Claude", command=claude, font=("Segoe UI", 11, "bold"),
                  bg="#1f6feb", fg="white", padx=12, pady=4).pack(side="left")
        tk.Button(fila, text="Ver en el portal", command=portal, font=("Segoe UI", 11), padx=10, pady=4).pack(side="left", padx=8)
        tk.Button(fila, text="Copiar pedido", command=lambda: self.copiar(texto), font=("Segoe UI", 11), padx=10, pady=4).pack(side="left")
        tk.Button(fila, text="Más tarde", command=cerrar, font=("Segoe UI", 11), padx=10, pady=4).pack(side="right")
        w.protocol("WM_DELETE_WINDOW", cerrar)
        w.update_idletasks()
        x = w.winfo_screenwidth() - w.winfo_reqwidth() - 30
        y = 30 + 40 * (len(self.abiertos) - 1)
        w.geometry(f"+{max(0, x)}+{y}")
        w.lift()
        w.focus_force()
        self.sonar()

    def copiar(self, texto):
        self.root.clipboard_clear()
        self.root.clipboard_append(texto)
        self.root.update()

    def revisar(self):
        try:
            ps = self.sb.pedidos()
            self.errores = 0
            ahora = time.time()
            ids = {p["id"] for p in ps}
            # se olvidan los que ya no están pendientes (tomados, anulados...)
            for i in [i for i in self.avisados if i not in ids]:
                self.avisados.pop(i)
                w = self.abiertos.pop(i, None)
                if w:
                    try:
                        w.destroy()
                    except tk.TclError:
                        pass
            for p in sorted(ps, key=lambda x: x["id"]):
                ultimo = self.avisados.get(p["id"])
                if self.primera:
                    self.avisados[p["id"]] = ahora    # al instalar: no avisa los que ya estaban (sí los recuerda luego)
                    continue
                if ultimo is None or (RECORDAR_MIN > 0 and ahora - ultimo >= RECORDAR_MIN * 60 and p["id"] not in self.abiertos):
                    log.info("Aviso pedido #%s (%s)", p["id"], "nuevo" if ultimo is None else "recordatorio")
                    self.avisados[p["id"]] = ahora
                    self.cartel(p)
            self.primera = False
            guardar_estado(self.avisados)
        except Exception as ex:
            self.errores += 1
            if self.errores in (1, 10) or self.errores % 60 == 0:
                log.warning("No pude consultar los pedidos (%s seguidas): %s", self.errores, ex)
        self.root.after(CADA_SEG * 1000, self.revisar)

    def correr(self):
        log.info("Aviso de guías iniciado (cada %s s)", CADA_SEG)
        self.root.after(500, self.revisar)
        self.root.mainloop()

    def prueba(self):
        ps = self.sb.pedidos(solo_pendientes=False, limite=1)
        if not ps:
            print("No hay pedidos en guias_pedidos todavía.")
            return
        w_cerrado = lambda: (not self.abiertos) and self.root.quit()

        def vigilar():
            w_cerrado()
            self.root.after(500, vigilar)
        self.cartel(ps[0])
        self.root.after(500, vigilar)
        self.root.mainloop()


def main():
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
