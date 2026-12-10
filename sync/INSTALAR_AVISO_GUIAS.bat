@echo off
rem Instala el aviso de pedidos de guia (Guias SIGSA del portal) en esta PC. Doble clic una sola vez.
rem Crea la tarea "CaravanasPecuaria_AvisoGuias" (cada 5 minutos, con tu usuario) y lo deja andando ya.
rem Se puede volver a correr: reemplaza la tarea.
set D=%~dp0
schtasks /Create /F /TN "CaravanasPecuaria_AvisoGuias" /SC MINUTE /MO 5 /TR "wscript.exe //B \"%D%oculto.vbs\" \"%D%GUIAS_AVISO.bat\"" /RL LIMITED
wscript.exe //B "%D%oculto.vbs" "%D%GUIAS_AVISO.bat"
echo.
echo Listo. Cuando alguien cargue un pedido de guia en el portal, en menos de 1 minuto aparece un cartel arriba a la derecha.
echo Para ver como es el cartel con el ultimo pedido: PROBAR_AVISO_GUIAS.bat
echo Para sacarlo: QUITAR_AVISO_GUIAS.bat
pause
