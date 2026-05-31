Add-Type -AssemblyName System.Windows.Forms

Write-Host "Monitoring mouse position. Press Ctrl + C to stop." -ForegroundColor Cyan

while ($true) {
    $pos = [System.Windows.Forms.Cursor]::Position
    $x = $pos.X
    $y = $pos.Y

    Clear-Host
    Write-Host "Mouse Position:" -ForegroundColor Yellow
    Write-Host "X = $x"
    Write-Host "Y = $y"

    Start-Sleep -Milliseconds 100
}