throw 'Disabled: watchdog restoration failed; review before reuse.'
$ErrorActionPreference = 'Stop'
$project='steep-river-76312352'; $branch='br-gentle-thunder-aqktfnat'
$raw=neon branches get $branch --project-id $project --output json
if ($LASTEXITCODE -ne 0) { throw 'Branch lookup failed.' }
$info=ConvertFrom-Json -InputObject ($raw -join [Environment]::NewLine)
if ($info.id -ne $branch -or $info.project_id -ne $project -or $info.name -ne 'step-06-rls-test' -or $info.current_state -ne 'ready' -or $info.init_source -ne 'parent-schema') { throw 'Disposable branch identity mismatch.' }
$raw=neon postgres computes list --branch $branch --project-id $project --output json
if ($LASTEXITCODE -ne 0) { throw 'Compute lookup failed.' }
$computes=@(ConvertFrom-Json -InputObject ($raw -join [Environment]::NewLine))
if ($computes.Count -ne 1 -or $computes[0].branch_id -ne $branch -or $computes[0].project_id -ne $project -or $computes[0].type -ne 'read_write' -or $computes[0].disabled) { throw 'Compute mismatch.' }
$owner=neon connection-string $branch --project-id $project --role-name neondb_owner --ssl verify-full 2>$null
if ($LASTEXITCODE -ne 0 -or -not $owner) { throw 'Owner unavailable.' }
$connector=neon connection-string $branch --project-id $project --role-name step06_connector --ssl verify-full 2>$null
if ($LASTEXITCODE -ne 0 -or -not $connector) { throw 'Connector unavailable.' }
if (([uri]$owner).Host -ne $computes[0].hosts.read_write_host -or ([uri]$connector).Host -ne $computes[0].hosts.read_write_host) { throw 'Endpoint mismatch.' }
try {
  $env:MCP_ISOLATION_APPROVED='verified-disposable-branch'
  $env:MCP_TEST_OWNER_URL=$owner; $env:MCP_TEST_CONNECTOR_URL=$connector
  node scripts/patch-pg-cloudflare.cjs
  if ($LASTEXITCODE -ne 0) { throw 'Socket patch verification failed.' }
  node scripts/mcp-permissive-harness.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Policy fault test failed or inconclusive.' }
} finally {
  Remove-Item Env:MCP_ISOLATION_APPROVED,Env:MCP_TEST_OWNER_URL,Env:MCP_TEST_CONNECTOR_URL -ErrorAction SilentlyContinue
  Remove-Variable owner,connector -ErrorAction SilentlyContinue
}

