@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title JBS 포토부스 - DSLR 셔터 브릿지
echo ============================================================
echo   JBS 포토부스 - DSLR 셔터 브릿지
echo ============================================================
echo.
echo   이 창은 켜 둔 채로 두세요. (닫으면 연동이 끊깁니다)
echo.

set "PY="
where py >nul 2>nul
if not errorlevel 1 set "PY=py -3"
if not defined PY (
  where python >nul 2>nul
  if not errorlevel 1 set "PY=python"
)
if not defined PY goto nopython

%PY% "%~dp0bridge.py" %*
set "CODE=%errorlevel%"
echo.
if not "%CODE%"=="0" echo [안내] 브릿지가 오류로 끝났습니다 (코드 %CODE%). 위 메시지를 확인하세요.
echo 창을 닫으려면 아무 키나 누르세요...
pause >nul
exit /b %CODE%

:nopython
echo [오류] 파이썬(python)을 찾지 못했습니다.
echo.
echo  1) https://www.python.org/downloads/ 에서 파이썬을 설치하세요.
echo  2) 설치 첫 화면에서 "Add python.exe to PATH" 를 꼭 체크하세요.
echo  3) 설치 후 이 파일을 다시 더블클릭하세요.
echo.
start "" https://www.python.org/downloads/
echo 창을 닫으려면 아무 키나 누르세요...
pause >nul
exit /b 1
