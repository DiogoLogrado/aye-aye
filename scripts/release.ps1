# Releases with a GitHub token for the repository's owner: optionally commits, pushes main, then
# runs `npm run release`. Useful when the computer's saved GitHub login (Git Credential Manager, gh)
# is another account.
#
# The token is asked for once, kept only in this process's environment (GH_TOKEN) while the script
# runs, and never saved or put on a command line. Git gets it from gh as its only credential helper
# for this push, so neither the saved Windows login nor an editor's askpass (VS Code's terminal sets
# GIT_ASKPASS to its own GitHub account) can supply another account.
#
# Usage, from the project folder:
#   powershell -ExecutionPolicy Bypass -File scripts\release.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -CommitMessage "feat: add export"
#
# The token: a fine-grained personal access token for this repository only, with
# "Contents: Read and write" (pushing and publishing releases both need it).
[CmdletBinding()]
param(
  # Commits all changes with this message first. Without it, the working tree must be clean.
  [string]$CommitMessage
)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

function Stop-Release([string]$Reason) { throw "Not releasing: $Reason" }

$package = Get-Content package.json -Raw | ConvertFrom-Json
$owner = $package.build.publish.owner
$repo = $package.build.publish.repo
$failed = $false
# Restored afterwards: the push must not fall back to an editor's askpass or a password prompt.
$savedAskPass = $env:GIT_ASKPASS
$savedTerminalPrompt = $env:GIT_TERMINAL_PROMPT

try {
  $branch = git branch --show-current
  if ($branch -ne 'main') { Stop-Release "releases are made from main (current branch: $branch)." }

  if (git status --porcelain) {
    if (-not $CommitMessage) { Stop-Release 'there are uncommitted changes. Commit them, or pass -CommitMessage "feat: ...".' }
    git add -A
    git commit -m $CommitMessage
    if ($LASTEXITCODE -ne 0) { Stop-Release 'the commit failed.' }
  }

  $secure = Read-Host "GitHub token for $owner/$repo (Contents: Read and write)" -AsSecureString
  $env:GH_TOKEN = [System.Net.NetworkCredential]::new('', $secure).Password
  if (-not $env:GH_TOKEN) { Stop-Release 'no token was given.' }

  # gh uses GH_TOKEN instead of its saved login. Make sure the token is the owner's, not another account's.
  $login = gh api user --jq .login 2>$null
  if ($LASTEXITCODE -ne 0) { Stop-Release 'GitHub refused the token. It may be mistyped or expired.' }
  if ($login -ne $owner) { Stop-Release "the token belongs to $login, not $owner." }
  Write-Host "Using the token of $login."

  # The empty credential.helper drops the saved Windows login; gh then answers with GH_TOKEN.
  # Credential helpers are asked before any askpass, and prompts are off, so no other account gets in.
  Remove-Item Env:GIT_ASKPASS -ErrorAction SilentlyContinue
  $env:GIT_TERMINAL_PROMPT = '0'
  git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push origin main
  if ($LASTEXITCODE -ne 0) { Stop-Release 'the push failed (see above).' }

  npm run release
  if ($LASTEXITCODE -ne 0) { Stop-Release 'npm run release failed (see above). Check GitHub for a leftover draft release before retrying.' }

  Write-Host "Released v$($package.version)." -ForegroundColor Green
} catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
  $failed = $true
} finally {
  Remove-Item Env:GH_TOKEN -ErrorAction SilentlyContinue
  $env:GIT_ASKPASS = $savedAskPass
  $env:GIT_TERMINAL_PROMPT = $savedTerminalPrompt
}

if ($failed) { exit 1 }
