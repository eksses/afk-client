@rem Minimal Windows launcher for a local build. CI uses gradlew.
@echo off
setlocal
set APP_HOME=%~dp0
set GRADLE_VERSION=8.10.2
set DIST=%USERPROFILE%\.gradle\wrapper\dists\gradle-%GRADLE_VERSION%-bin
if not exist "%DIST%\gradle-%GRADLE_VERSION%\bin\gradle.bat" (
  echo Download Gradle %GRADLE_VERSION% once, then run this file again.
  exit /b 1
)
call "%DIST%\gradle-%GRADLE_VERSION%\bin\gradle.bat" -p "%APP_HOME%" %*
