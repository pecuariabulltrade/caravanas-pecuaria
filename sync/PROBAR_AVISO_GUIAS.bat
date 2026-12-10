@echo off
rem Muestra el cartel con el ultimo pedido de guia cargado (aunque ya se haya avisado). Sirve para probar.
cd /d "%~dp0"
python guias_aviso.py --prueba
if errorlevel 1 pause
