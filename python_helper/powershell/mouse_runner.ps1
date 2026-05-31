param(
    [string]$InputFile = "run.txt",
    [int]$LoopCount = 1,
    [int]$StartFrom = 1
)

Add-Type -AssemblyName System.Windows.Forms

Add-Type @"
using System;
using System.Runtime.InteropServices;

public class InputAction {

    // Mouse
    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(int dwFlags, int dx, int dy, int dwData, int dwExtraInfo);

    public const int LEFTDOWN = 0x0002;
    public const int LEFTUP   = 0x0004;

    // Keyboard
    [DllImport("user32.dll")]
    public static extern void keybd_event(byte bVk, byte bScan, int dwFlags, int dwExtraInfo);

    public const int KEYDOWN = 0x0000;
    public const int KEYUP   = 0x0002;

    public const int VK_SHIFT = 0x10;

    public const byte VK_CONTROL = 0x11;
    public const byte VK_C = 0x43;
    public const byte VK_V = 0x56;
    public const byte VK_A = 0x41;
    public const byte VK_E = 0x45;
    public const byte VK_ENTER = 0x0D;
    public const byte VK_TAB = 0x09;
    public const int VK_Z = 0x5A;
}
"@

# Helper function to type plain text (numbers, letters, dot, space)
# function Type-Text($text) {
#     foreach ($char in $text.ToCharArray()) {
#         switch ($char) {
#             " " { $vk = [byte][System.Windows.Forms.Keys]::Space }
#             "." { $vk = [byte][System.Windows.Forms.Keys]::OemPeriod }
#             default { $vk = [byte][System.Windows.Forms.Keys]::Parse([System.Windows.Forms.Keys], $char.ToString().ToUpper()) }
#         }
#         [InputAction]::keybd_event($vk,0,[InputAction]::KEYDOWN,0)
#         Start-Sleep -Milliseconds 20
#         [InputAction]::keybd_event($vk,0,[InputAction]::KEYUP,0)
#         Start-Sleep -Milliseconds 20
#     }
# }

function Type-Text($text) {

    Add-Type -AssemblyName System.Windows.Forms

    # Escape all SendKeys special characters
    $escaped = $text `
        -replace '\{', '{{}' `
        -replace '\}', '{}}' `
        -replace '\+', '{+}' `
        -replace '\^', '{^}' `
        -replace '%', '{%}' `
        -replace '~', '{~}' `
        -replace '\(', '{(}' `
        -replace '\)', '{)}' `
        -replace '\[', '{[}' `
        -replace '\]', '{]}'

    # Type exactly as-is:
    # - lowercase
    # - UPPERCASE
    # - punctuation
    # - symbols
    [System.Windows.Forms.SendKeys]::SendWait($escaped)
}

# Validate input
if (-not (Test-Path $InputFile)) {
    Write-Host "File not found: $InputFile" -ForegroundColor Red
    exit 1
}

if ($LoopCount -lt 0) {
    Write-Host "Loop count must be >= 0" -ForegroundColor Red
    exit 1
}

if ($StartFrom -lt 0) {
    Write-Host "StartFrom must be >= 0" -ForegroundColor Red
    exit 1
}

Write-Host "Automation file : $InputFile" -ForegroundColor Cyan
Write-Host "Loop count      : $LoopCount (0 = infinite)" -ForegroundColor Cyan
Write-Host "Start from      : $StartFrom" -ForegroundColor Cyan
Write-Host "Press Ctrl+C to stop`n" -ForegroundColor Yellow

$loopIndex = $StartFrom - 1

while ($LoopCount -eq 0 -or $loopIndex -lt ($StartFrom - 1 + $LoopCount)) {

    $loopIndex++
    Write-Host "=== Loop #$loopIndex ===" -ForegroundColor Green

    Get-Content $InputFile | ForEach-Object {

        $line = $_.Trim().ToLower()

        if ($line -eq "" -or $line.StartsWith("#")) {
            return
        }

        Write-Host "Executing: $line" -ForegroundColor Gray


        # type any text
        if ($line -match '^type\s+(.+)$') {
            $text = $matches[1]
            Type-Text $text
            return
        }

        # sleep 1
        if ($line -match '^sleep\s+(\d+)$') {
            Start-Sleep -Seconds ([int]$matches[1])
            return
        }

        # move x,y
        if ($line -match '^move\s+(-?\d+)\s*,\s*(-?\d+)$') {
            [InputAction]::SetCursorPos($matches[1], $matches[2]) | Out-Null
            return
        }

        # leftclick
        if ($line -eq 'leftclick') {
            [InputAction]::mouse_event([InputAction]::LEFTDOWN,0,0,0,0)
            Start-Sleep -Milliseconds 50
            [InputAction]::mouse_event([InputAction]::LEFTUP,0,0,0,0)
            return
        }

        # clickanddrag x1,y1 x2,y2
        if ($line -match '^clickanddrag\s+(-?\d+)\s*,\s*(-?\d+)\s+(-?\d+)\s*,\s*(-?\d+)$') {
            $x1 = [int]$matches[1]
            $y1 = [int]$matches[2]
            $x2 = [int]$matches[3]
            $y2 = [int]$matches[4]

            [InputAction]::SetCursorPos($x1, $y1) | Out-Null
            Start-Sleep -Milliseconds 100
            [InputAction]::mouse_event([InputAction]::LEFTDOWN,0,0,0,0)
            Start-Sleep -Milliseconds 150
            [InputAction]::SetCursorPos($x2, $y2) | Out-Null
            Start-Sleep -Milliseconds 150
            [InputAction]::mouse_event([InputAction]::LEFTUP,0,0,0,0)
            return
        }

        # ctrl-c
        if ($line -eq 'ctrl-c') {
            [InputAction]::keybd_event([InputAction]::VK_CONTROL,0,[InputAction]::KEYDOWN,0)
            [InputAction]::keybd_event([InputAction]::VK_C,0,[InputAction]::KEYDOWN,0)
            Start-Sleep -Milliseconds 50
            [InputAction]::keybd_event([InputAction]::VK_C,0,[InputAction]::KEYUP,0)
            [InputAction]::keybd_event([InputAction]::VK_CONTROL,0,[InputAction]::KEYUP,0)
            return
        }

        # ctrl-e
        if ($line -eq 'ctrl-e') {
            [InputAction]::keybd_event([InputAction]::VK_CONTROL,0,[InputAction]::KEYDOWN,0)
            [InputAction]::keybd_event([InputAction]::VK_E,0,[InputAction]::KEYDOWN,0)
            Start-Sleep -Milliseconds 50
            [InputAction]::keybd_event([InputAction]::VK_E,0,[InputAction]::KEYUP,0)
            [InputAction]::keybd_event([InputAction]::VK_CONTROL,0,[InputAction]::KEYUP,0)
            return
        }

        # shift-z
        if ($line -eq 'shift-z') {
            [InputAction]::keybd_event([InputAction]::VK_SHIFT,0,[InputAction]::KEYDOWN,0)
            [InputAction]::keybd_event([InputAction]::VK_Z,0,[InputAction]::KEYDOWN,0)
            Start-Sleep -Milliseconds 50
            [InputAction]::keybd_event([InputAction]::VK_Z,0,[InputAction]::KEYUP,0)
            [InputAction]::keybd_event([InputAction]::VK_SHIFT,0,[InputAction]::KEYUP,0)
            return
        }

        # ctrl-v (with loop prefix)
        if ($line -eq 'ctrl-v') {
            #Type-Text "$loopIndex. "
            #Start-Sleep -Milliseconds 100
            [InputAction]::keybd_event([InputAction]::VK_CONTROL,0,[InputAction]::KEYDOWN,0)
            [InputAction]::keybd_event([InputAction]::VK_V,0,[InputAction]::KEYDOWN,0)
            Start-Sleep -Milliseconds 50
            [InputAction]::keybd_event([InputAction]::VK_V,0,[InputAction]::KEYUP,0)
            [InputAction]::keybd_event([InputAction]::VK_CONTROL,0,[InputAction]::KEYUP,0)
            return
        }

        # ctrl-a
        if ($line -eq 'ctrl-a') {
            [InputAction]::keybd_event([InputAction]::VK_CONTROL,0,[InputAction]::KEYDOWN,0)
            [InputAction]::keybd_event([InputAction]::VK_A,0,[InputAction]::KEYDOWN,0)
            Start-Sleep -Milliseconds 50
            [InputAction]::keybd_event([InputAction]::VK_A,0,[InputAction]::KEYUP,0)
            [InputAction]::keybd_event([InputAction]::VK_CONTROL,0,[InputAction]::KEYUP,0)
            return
        }

        # enter
        if ($line -eq 'enter') {
            [InputAction]::keybd_event([InputAction]::VK_ENTER,0,[InputAction]::KEYDOWN,0)
            Start-Sleep -Milliseconds 30
            [InputAction]::keybd_event([InputAction]::VK_ENTER,0,[InputAction]::KEYUP,0)
            return
        }

        # tab
        if ($line -eq 'tab') {
            [InputAction]::keybd_event([InputAction]::VK_TAB,0,[InputAction]::KEYDOWN,0)
            Start-Sleep -Milliseconds 30
            [InputAction]::keybd_event([InputAction]::VK_TAB,0,[InputAction]::KEYUP,0)
            return
        }

        Write-Host "Unknown command: $line" -ForegroundColor Red
    }
}