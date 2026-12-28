@echo off
rem 0.6-A evidence probe build (MSVC x64 BuildTools, same deps as core/CMakeLists.txt)
rem vcvars64.bat/Enter-VsDevShell fails in this environment ("\Microsoft ... unexpected"); set INCLUDE/LIB explicitly.
set "MSVC=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207"
set "SDK=C:\Program Files (x86)\Windows Kits\10"
set "SDKV=10.0.26100.0"
set "INCLUDE=%MSVC%\include;%SDK%\Include\%SDKV%\ucrt;%SDK%\Include\%SDKV%\shared;%SDK%\Include\%SDKV%\um"
set "LIB=%MSVC%\lib\x64;%SDK%\Lib\%SDKV%\ucrt\x64;%SDK%\Lib\%SDKV%\um\x64"
set "CLX=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64\cl.exe"
cd /d "%~dp0"
"%CLX%" /nologo /W3 /I "C:\dev\moonlight-qt-deps\include\x64\SDL2" sdl_probe.c /Fe:sdl_probe.exe /link /LIBPATH:"C:\dev\moonlight-qt-deps\lib\x64" SDL2.lib
if errorlevel 1 exit /b 1
"%CLX%" /nologo /W3 /I "C:\dev\moonlight-qt-deps\include\x64\SDL2" sdl_thread_probe.c /Fe:sdl_thread_probe.exe /link /LIBPATH:"C:\dev\moonlight-qt-deps\lib\x64" SDL2.lib

