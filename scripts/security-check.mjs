#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SOURCE_DIRS = ['packages', 'services', 'apps', 'evals', 'scripts'];

function commandExists(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function runCheck(label, cmd, args) {
  console.log(`\n[007] Running: ${label}`);
  try {
    execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
    return { label, status: 'PASS' };
  } catch {
    return { label, status: 'FAIL' };
  }
}

function collectFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.expo') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) collectFiles(full, out);
    else if (/\.(ts|tsx|js|mjs|json|sql|yml|yaml)$/.test(entry)) out.push(full);
  }
  return out;
}

function runStaticPatternGuard() {
  console.log('\n[007] Running: Local Static Secret & Dangerous Pattern Guard');
  const findings = [];
  const rules = [
    { name: 'Hardcoded Google API Key', regex: /AIza[0-9A-Za-z\-_]{35}/g },
    { name: 'Private Key Material', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
    { name: 'Dynamic eval/Function', regex: /\b(?:eval|new Function)\s*\(/g },
  ];

  for (const rel of SOURCE_DIRS) {
    for (const file of collectFiles(join(ROOT, rel))) {
      if (file.endsWith('security-check.mjs')) continue;
      const content = readFileSync(file, 'utf8');
      for (const rule of rules) {
        if (rule.regex.test(content)) {
          findings.push(`${rule.name} in ${file.replace(ROOT + '/', '')}`);
        }
      }
    }
  }

  if (existsSync(join(ROOT, '.env'))) {
    try {
      const tracked = execFileSync('git', ['ls-files', '.env'], { cwd: ROOT, encoding: 'utf8' }).trim();
      if (tracked) findings.push('.env is tracked by Git!');
    } catch {
      // Git repo may not be initialized yet
    }
  }

  if (findings.length > 0) {
    for (const f of findings) console.error(`  FAIL: ${f}`);
    return { label: 'Local Static Guard', status: 'FAIL' };
  }
  console.log('  PASS: Zero hardcoded keys, private keys, or eval patterns found.');
  return { label: 'Local Static Guard', status: 'PASS' };
}

const results = [];
results.push(runStaticPatternGuard());

if (existsSync(join(ROOT, 'node_modules'))) {
  results.push(runCheck('TypeScript Typecheck', 'npm', ['run', 'typecheck']));
  results.push(runCheck('ESLint', 'npm', ['run', 'lint']));
} else {
  console.log('\n[007] Skipping typecheck/lint (node_modules not installed yet).');
}

if (existsSync(join(ROOT, 'package-lock.json'))) {
  results.push(runCheck('npm audit (high+)', 'npm', ['audit', '--audit-level=high']));
} else {
  console.log('\n[007] Skipping npm audit (package-lock.json not generated yet).');
}

if (commandExists('semgrep')) {
  results.push(runCheck('Semgrep SAST', 'semgrep', ['scan', '--config', 'p/owasp-top-ten', '--error', 'services', 'apps', 'packages']));
} else {
  console.log('\n[007] Optional tool not installed locally: semgrep (configured in GitHub Actions CI).');
}

if (commandExists('gitleaks')) {
  results.push(runCheck('Gitleaks Secret Scan', 'gitleaks', ['detect', '--source', '.', '--no-git']));
} else {
  console.log('\n[007] Optional tool not installed locally: gitleaks (configured in GitHub Actions CI).');
}

if (commandExists('trivy')) {
  results.push(runCheck('Trivy IaC Scan', 'trivy', ['config', '--severity', 'CRITICAL,HIGH', '--exit-code', '1', 'infra']));
} else {
  console.log('\n[007] Optional tool not installed locally: trivy (configured in GitHub Actions CI).');
}

const failed = results.filter((r) => r.status === 'FAIL');
console.log('\n=== 007 Security Check Summary ===');
for (const r of results) console.log(`  ${r.status}: ${r.label}`);
process.exit(failed.length > 0 ? 1 : 0);
