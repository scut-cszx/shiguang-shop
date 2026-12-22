@echo off
cd /d "%~dp0"
if not exist target\shiguang.jar (
  call npm.cmd ci
  if errorlevel 1 exit /b 1
  call npm.cmd run build
  if errorlevel 1 exit /b 1
  call mvn.cmd package
  if errorlevel 1 exit /b 1
)
echo Open http://127.0.0.1:8080 after startup
"%JAVA_HOME%\bin\java.exe" -jar target\shiguang.jar
pause
