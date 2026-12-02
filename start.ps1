$ErrorActionPreference = "Stop"

if (-not (Test-Path "backend/node_modules")) {
  Write-Host "Installing backend dependencies..."
  npm --prefix backend install
}
if (-not (Test-Path "frontend/node_modules")) {
  Write-Host "Installing frontend dependencies..."
  npm --prefix frontend install
}

Write-Host "Building backend & frontend..."
npm run build

Write-Host "Starting Rodic RFI Workflow & Progress Monitor at http://localhost:3001 ..."
npm start
