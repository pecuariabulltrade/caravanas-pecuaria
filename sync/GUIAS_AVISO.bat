@echo off
rem Aviso de pedidos de guia (cartel en pantalla). Lo lanza la tarea CaravanasPecuaria_AvisoGuias cada 5 minutos;
rem si ya esta abierto, la segunda copia sale sola.
cd /d "%~dp0"
where pythonw >nul 2>&1 && (start "" pythonw guias_aviso.py) || (python guias_aviso.py)
