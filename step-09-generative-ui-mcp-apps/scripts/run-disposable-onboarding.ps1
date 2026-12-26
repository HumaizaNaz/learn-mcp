param([switch]$SocketOnly, [switch]$InspectFixtures)
# REVIEW DRAFT ONLY. Running the full test creates local D1 state and writes fictional
# PostgreSQL fixtures/orders to the named disposable branch. Obtain approval first.
$ErrorActionPreference = 'Stop'
$project = 'steep-river-76312352'
$branch = 'br-gentle-thunder-aqktfnat'
$branchRaw = neon branches get $branch --project-id $project --output json
if ($LASTEXITCODE -ne 0) { throw 'Branch metadata unavailable.' }
$branchInfo = ConvertFrom-Json -InputObject ($branchRaw -join [Environment]::NewLine)
if ($branchInfo.id -ne $branch -or $branchInfo.project_id -ne $project -or $branchInfo.name -ne 'step-06-rls-test' -or $branchInfo.current_state -ne 'ready' -or $branchInfo.init_source -ne 'parent-schema') { throw 'Disposable branch identity mismatch.' }
$computeRaw = neon postgres computes list --branch $branch --project-id $project --output json
if ($LASTEXITCODE -ne 0) { throw 'Compute metadata unavailable.' }
$computes = ConvertFrom-Json -InputObject ($computeRaw -join [Environment]::NewLine)
if (@($computes).Count -ne 1 -or $computes.branch_id -ne $branch -or $computes.project_id -ne $project -or $computes.type -ne 'read_write' -or $computes.disabled) { throw 'Compute metadata mismatch.' }
$owner = neon connection-string $branch --project-id $project --role-name neondb_owner --ssl verify-full 2>$null
if ($LASTEXITCODE -ne 0 -or -not $owner) { throw 'Owner connection unavailable.' }
$connector = neon connection-string $branch --project-id $project --role-name step06_connector --ssl verify-full 2>$null
if ($LASTEXITCODE -ne 0 -or -not $connector) { throw 'Connector connection unavailable.' }
if (([uri]$owner).Host -ne $computes.hosts.read_write_host -or ([uri]$connector).Host -ne $computes.hosts.read_write_host) { throw 'Connection endpoint mismatch.' }
try {
  $env:MCP_ISOLATION_APPROVED = 'verified-disposable-branch'
  $env:MCP_TEST_OWNER_URL = $owner
  $env:MCP_TEST_CONNECTOR_URL = $connector
  if ($InspectFixtures) {
    node scripts/inspect-mcp-fixtures.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Fixture inspection failed.' }
    return
  }
  if ($SocketOnly) { $env:MCP_SOCKET_REPRO = 'true' }
  node scripts/patch-pg-cloudflare.cjs
  if ($LASTEXITCODE -ne 0) { throw 'Socket patch failed verification.' }
  node node_modules/vitest/vitest.mjs run --config vitest.disposable-onboarding.config.ts --no-file-parallelism
  if ($LASTEXITCODE -ne 0) { throw 'MCP isolation test failed; fictional PostgreSQL fixtures may remain on the disposable branch.' }
} finally {
  Remove-Item Env:MCP_ISOLATION_APPROVED,Env:MCP_TEST_OWNER_URL,Env:MCP_TEST_CONNECTOR_URL,Env:MCP_SOCKET_REPRO -ErrorAction SilentlyContinue
}
