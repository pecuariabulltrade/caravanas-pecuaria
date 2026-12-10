@echo off
rem Saca el aviso de pedidos de guia: borra la tarea y cierra el aviso abierto.
schtasks /Delete /F /TN "CaravanasPecuaria_AvisoGuias"
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*guias_aviso.py*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>&1
echo Aviso de guias quitado.
pause
