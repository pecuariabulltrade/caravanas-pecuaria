@echo off
rem Instala (o actualiza) el aviso de pedidos de guia en esta PC. Doble clic una sola vez.
rem Crea la tarea "CaravanasPecuaria_AvisoGuias" (cada 5 minutos, con tu usuario) y lo deja andando ya.
rem Se puede volver a correr: reemplaza la tarea y reinicia el aviso con la version nueva.
set D=%~dp0
cd /d "%D%"
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*guias_aviso.py*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>&1
echo.
echo Listo. Cuando alguien cargue un pedido de guia en el portal, en menos de 1 minuto aparece un cartel arriba a la derecha.
echo.
echo AVISO EN EL CELULAR: instala la app "ntfy" (Play Store / App Store), toca + y suscribite a este canal:
python guias_aviso.py --canal
schtasks /Create /F /TN "CaravanasPecuaria_AvisoGuias" /SC MINUTE /MO 5 /TR "wscript.exe //B \"%D%oculto.vbs\" \"%D%GUIAS_AVISO.bat\"" /RL LIMITED >nul
start "" wscript.exe //B "%D%oculto.vbs" "%D%GUIAS_AVISO.bat"
echo (dejalo en el servidor ntfy.sh, que viene por defecto). No compartas el nombre del canal.
echo.
echo Para ver como es el cartel con el ultimo pedido: PROBAR_AVISO_GUIAS.bat
echo Para sacarlo: QUITAR_AVISO_GUIAS.bat
pause
