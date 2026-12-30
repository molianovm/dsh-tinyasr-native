<#
.SYNOPSIS
  Безопасная очистка worktree'ов после слияния веток тикетов (retro 2026-12-30).
.DESCRIPTION
  Порядок важен: сначала снимаются junction'ы внутри worktree'ов (engine\tinyasr
  указывает на клон в другом месте; git worktree remove спотыкается о
  gitignored-содержимое), затем git worktree remove --force, затем (опционально,
  явно перечисленные ветки) git branch -D. Main-worktree и ветки main/salvage/*
  не трогаются никогда. Ветки удаляются ТОЛЬКО явно через -DeleteBranches:
  автоматический снос всех веток опасен (feature-ветки в работе).
.EXAMPLE
  pwsh -File scripts/cleanup-worktrees.ps1 -RepoPath C:\repo -DeleteBranches t2-skeleton,t3-native
  pwsh -File scripts/cleanup-worktrees.ps1 -RepoPath C:\repo -DryRun
#>
param(
  [Parameter(Mandatory = $true)][string]$RepoPath,
  [string[]]$DeleteBranches = @(),
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
Set-Location $RepoPath
$main = (git rev-parse --show-toplevel).Trim()
$paths = git worktree list --porcelain | Select-String '^worktree ' |
  ForEach-Object { ($_ -split ' ', 2)[1] }
foreach ($path in $paths) {
  if ($path -eq $main -or $path -eq "$main.git" -or -not (Test-Path $path)) { continue }
  if ($DryRun) { Write-Output "dry-run: снёс бы $path"; continue }
  Get-ChildItem $path -Recurse -Depth 3 -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.LinkType } |
    ForEach-Object {
      Write-Output "unlink junction: $($_.FullName) -> $($_.Target)"
      Remove-Item -LiteralPath $_.FullName -Force
    }
  git worktree remove --force $path
  Write-Output "removed: $path"
}
foreach ($branch in $DeleteBranches) {
  if ($DryRun) { Write-Output "dry-run: удалил бы ветку $branch"; continue }
  git branch -D $branch
}
Write-Output '--- остаток ---'
git worktree list
git branch -a
