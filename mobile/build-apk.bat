@echo off
setlocal

set "JAVA_HOME=D:\Softwares\2_Research\Android\Android Studio\jbr"
set "ANDROID_HOME=C:\Users\ZelinZhou\AppData\Local\Android\Sdk"
set "PATH=%JAVA_HOME%\bin;%ANDROID_HOME%\platform-tools;%PATH%"

call npm.cmd run build
if errorlevel 1 exit /b %errorlevel%

call npx.cmd capacitor sync android
if errorlevel 1 exit /b %errorlevel%

cd android
call gradlew.bat assembleDebug
exit /b %errorlevel%
