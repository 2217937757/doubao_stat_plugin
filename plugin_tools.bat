@echo off
chcp 65001 >nul
:: 项目根目录（已替换中文文件夹为英文项目名）
set "ROOT=D:\study_hz\doubao_stat_plugin"
cd /d "%ROOT%"

:MENU
cls
echo ======================豆包统计插件CMD工具======================
echo 1. 查看当前目录所有插件文件
echo 2. 一键打开插件文件夹（资源管理器）
echo 3. 复制插件完整路径到剪贴板（浏览器加载扩展用）
echo 4. 校验6个核心文件是否齐全，检测缺失
echo 5. 本地统计数据备份操作指引
echo 0. 退出工具
echo ==============================================================
set /p opt=请输入操作数字：

if "%opt%"=="1" goto LIST_FILE
if "%opt%"=="2" goto OPEN_FOLDER
if "%opt%"=="3" goto COPY_PATH
if "%opt%"=="4" goto CHECK_FILES
if "%opt%"=="5" goto BACKUP_GUIDE
if "%opt%"=="0" exit
echo 输入错误，请重新选择
pause
goto MENU

:LIST_FILE
echo.
echo 当前插件目录文件列表：
dir /b
echo.
pause
goto MENU

:OPEN_FOLDER
start "" "%ROOT%"
echo 已打开插件项目文件夹
pause
goto MENU

:COPY_PATH
echo %ROOT% | clip
echo 插件路径已复制到剪贴板！
echo 使用：浏览器扩展管理页 → 加载已解压扩展 → 粘贴路径
pause
goto MENU

:CHECK_FILES
echo 正在校验插件必需文件...
set miss=0
if not exist manifest.json (echo × 缺失 manifest.json & set miss=1)
if not exist shared.js (echo × 缺失 shared.js & set miss=1)
if not exist content.js (echo × 缺失 content.js & set miss=1)
if not exist popup.html (echo × 缺失 popup.html & set miss=1)
if not exist popup.js (echo × 缺失 popup.js & set miss=1)
if not exist style.css (echo × 缺失 style.css & set miss=1)
if %miss% equ 0 (echo √ 全部核心文件齐全，可直接加载插件)
echo.
pause
goto MENU

:BACKUP_GUIDE
echo ==========统计数据备份操作指引==========
echo 1. 浏览器打开扩展管理页 chrome://extensions/
echo 2. 点击右上角插件图标，打开统计面板
echo 3. 点击【导出数据】，下载json备份文件妥善保存
echo 4. 备份文件不受插件卸载、浏览器清理缓存影响
echo ========================================
echo.
pause
goto MENU
