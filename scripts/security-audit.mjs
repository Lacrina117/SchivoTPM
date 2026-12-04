#!/usr/bin/env node
/**
 * Schivo 360 — Automated Zero Trust Security Audit Gate
 * Fails with exit code != 0 if ANY critical/high security violation is detected:
 *   1. Secret scanning (service_role, private keys, hardcoded passwords)
 *   2. Dangerous XSS / code-execution sinks (dangerouslySetInnerHTML, innerHTML, eval, new Function)
 *   3. Mandatory Grade A+ security headers & CSP in vercel.json + assetlinks.json Content-Type
 *   4. Explicit `sourcemap: false` in vite.config.ts
 *   5. Dangerous open RLS policies (`USING (true)` / `WITH CHECK (true)`) in SQL files
 *   6. Production dependency vulnerabilities (`high` or `critical`) via `npm audit --omit=dev`
 *   7. Defensive controls presence (CSV formula neutralization, magic-byte file validation, no raw console.log)
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const findings = [];
const passes = [];

function addFinding(id, severity, category, file, message) {
  findings.push({ id, severity, category, file, message });
}

function addPass(label) {
  passes.push(label);
}

function walkFiles(dir, extensions, ignoreDirs = new Set(['node_modules', 'dist', '.git'])) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!ignoreDirs.has(entry.name)) {
        results.push(...walkFiles(full, extensions, ignoreDirs));
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!extensions || extensions.has(ext)) {
        results.push(full);
      }
    }
  }
  return results;
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replace(/\\/g, '/');
}

// -----------------------------------------------------------------------------
// CHECK 1: SECRET SCANNING & HARDCODED CREDENTIALS
// -----------------------------------------------------------------------------
const codeFiles = walkFiles(path.join(ROOT, 'src'), new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs']));
const configFiles = [
  path.join(ROOT, 'index.html'),
  path.join(ROOT, 'vercel.json'),
  path.join(ROOT, 'vite.config.ts'),
  path.join(ROOT, '.env.example'),
].filter((f) => fs.existsSync(f));

const secretRules = [
  {
    name: 'Supabase service_role key',
    regex: /service_role|sb_secret_[A-Za-z0-9_-]{12,}/i,
  },
  {
    name: 'PEM Private Key',
    regex: /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/,
  },
  {
    name: 'Hardcoded password literal',
    regex: /\bpassword\s*:\s*['"][^'"]{2,}['"]/i,
  },
  {
    name: 'Hardcoded secret/API key assignment',
    regex: /\b(SUPABASE_SERVICE_ROLE_KEY|PRIVATE_KEY|JWT_SECRET)\s*[:=]\s*['"][^'"]{6,}['"]/i,
  },
];

let secretHits = 0;
for (const file of [...codeFiles, ...configFiles]) {
  const content = fs.readFileSync(file, 'utf8');
  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    for (const rule of secretRules) {
      if (rule.regex.test(line)) {
        secretHits += 1;
        addFinding(
          'GATE-SECRET',
          'CRITICAL',
          'Secrets & Credentials',
          `${rel(file)}:${idx + 1}`,
          `${rule.name} detectado en el código fuente.`
        );
      }
    }
  });
}
if (secretHits === 0) {
  addPass('Escaneo de secretos y contraseñas hardcoded (0 hallazgos)');
}

// -----------------------------------------------------------------------------
// CHECK 2: DANGEROUS XSS / DYNAMIC CODE EXECUTION SINKS + RAW CONSOLE.LOG
// -----------------------------------------------------------------------------
const sinkRules = [
  { name: 'dangerouslySetInnerHTML', regex: /\bdangerouslySetInnerHTML\b/ },
  { name: 'innerHTML assignment/access', regex: /\.innerHTML\b/ },
  { name: 'outerHTML assignment/access', regex: /\.outerHTML\b/ },
  { name: 'document.write()', regex: /\bdocument\.write\s*\(/ },
  { name: 'eval()', regex: /\beval\s*\(/ },
  { name: 'new Function()', regex: /\bnew\s+Function\s*\(/ },
];

let sinkHits = 0;
let consoleLogHits = 0;
for (const file of codeFiles) {
  const content = fs.readFileSync(file, 'utf8');
  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
    for (const rule of sinkRules) {
      if (rule.regex.test(line)) {
        sinkHits += 1;
        addFinding(
          'GATE-XSS',
          'HIGH',
          'XSS / Code Injection',
          `${rel(file)}:${idx + 1}`,
          `Uso prohibido de ${rule.name}.`
        );
      }
    }
    if (/\bconsole\.log\s*\(/.test(line)) {
      consoleLogHits += 1;
      addFinding(
        'GATE-LOG',
        'MEDIUM',
        'Production Log Hygiene',
        `${rel(file)}:${idx + 1}`,
        'Uso directo de console.log en src/ (usa safeLogger solo en DEV).'
      );
    }
  });
}
if (sinkHits === 0) {
  addPass('Sin sinks XSS ni ejecución dinámica insegura (dangerouslySetInnerHTML/innerHTML/eval/new Function)');
}
if (consoleLogHits === 0) {
  addPass('Sin llamadas directas a console.log en src/');
}

// -----------------------------------------------------------------------------
// CHECK 3: GRADE A+ SECURITY HEADERS & CSP IN vercel.json
// -----------------------------------------------------------------------------
const vercelPath = path.join(ROOT, 'vercel.json');
if (!fs.existsSync(vercelPath)) {
  addFinding('GATE-EDGE', 'CRITICAL', 'Edge Headers', 'vercel.json', 'Archivo vercel.json ausente.');
} else {
  let vercelConfig;
  try {
    vercelConfig = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));
  } catch (err) {
    addFinding(
      'GATE-EDGE',
      'CRITICAL',
      'Edge Headers',
      'vercel.json',
      `JSON inválido en vercel.json: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (vercelConfig) {
    const headerRules = Array.isArray(vercelConfig.headers) ? vercelConfig.headers : [];
    const globalRule = headerRules.find((h) => h.source === '/(.*)');
    const headerMap = new Map(
      (globalRule?.headers ?? []).map((h) => [String(h.key).toLowerCase(), String(h.value)])
    );

    const requiredHeaders = [
      ['strict-transport-security', /max-age=63072000/i],
      ['x-content-type-options', /^nosniff$/i],
      ['x-frame-options', /^deny$/i],
      ['referrer-policy', /strict-origin-when-cross-origin/i],
      ['cross-origin-opener-policy', /^same-origin$/i],
      ['permissions-policy', /camera=\(self\).*microphone=\(self\).*geolocation=\(\)/i],
      ['content-security-policy', /default-src\s+'self'/i],
    ];

    let headersOk = true;
    for (const [key, pattern] of requiredHeaders) {
      const val = headerMap.get(key);
      if (!val || !pattern.test(val)) {
        headersOk = false;
        addFinding(
          'GATE-HEADERS',
          'HIGH',
          'Edge Headers',
          'vercel.json',
          `Cabecera de seguridad obligatoria faltante o débil en /(.*): ${key}`
        );
      }
    }

    const csp = headerMap.get('content-security-policy') ?? '';
    if (csp) {
      if (/unsafe-eval/i.test(csp)) {
        headersOk = false;
        addFinding('GATE-CSP', 'HIGH', 'CSP', 'vercel.json', 'CSP contiene unsafe-eval.');
      }
      for (const directive of ["object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'"]) {
        if (!csp.includes(directive)) {
          headersOk = false;
          addFinding('GATE-CSP', 'HIGH', 'CSP', 'vercel.json', `CSP omite directiva obligatoria: ${directive}`);
        }
      }
    }

    const assetLinksRule = headerRules.find((h) => h.source === '/.well-known/assetlinks.json');
    const assetLinksCt = (assetLinksRule?.headers ?? []).find(
      (h) => String(h.key).toLowerCase() === 'content-type'
    );
    if (!assetLinksCt || !/application\/json/i.test(String(assetLinksCt.value))) {
      headersOk = false;
      addFinding(
        'GATE-ASSETLINKS',
        'MEDIUM',
        'Android Asset Links',
        'vercel.json',
        'Falta Content-Type: application/json para /.well-known/assetlinks.json.'
      );
    }

    if (headersOk) {
      addPass('Cabeceras Grado A+, CSP estricta y regla /.well-known/assetlinks.json verificadas en vercel.json');
    }
  }
}

// -----------------------------------------------------------------------------
// CHECK 4: EXPLICIT `sourcemap: false` IN vite.config.ts
// -----------------------------------------------------------------------------
const vitePath = path.join(ROOT, 'vite.config.ts');
if (!fs.existsSync(vitePath)) {
  addFinding('GATE-VITE', 'HIGH', 'Build Hardening', 'vite.config.ts', 'Archivo vite.config.ts ausente.');
} else {
  const viteSrc = fs.readFileSync(vitePath, 'utf8');
  if (!/sourcemap\s*:\s*false/.test(viteSrc)) {
    addFinding(
      'GATE-VITE',
      'HIGH',
      'Build Hardening',
      'vite.config.ts',
      'Falta configuración explícita `sourcemap: false` en vite.config.ts.'
    );
  } else {
    addPass('vite.config.ts declara explícitamente sourcemap: false');
  }
}

// -----------------------------------------------------------------------------
// CHECK 5: SQL RLS POLICIES (NO UNJUSTIFIED USING (true) / WITH CHECK (true))
// -----------------------------------------------------------------------------
const sqlFiles = walkFiles(path.join(ROOT, 'supabase'), new Set(['.sql']));
let sqlIssues = 0;
for (const file of sqlFiles) {
  const content = fs.readFileSync(file, 'utf8');
  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('--')) return;
    if (/\b(using|with\s+check)\s*\(\s*true\s*\)/i.test(line)) {
      const prevLine = idx > 0 ? lines[idx - 1] : '';
      const hasJustification =
        /audit-allow-open-policy:/i.test(line) || /audit-allow-open-policy:/i.test(prevLine);
      if (!hasJustification) {
        sqlIssues += 1;
        addFinding(
          'GATE-RLS',
          'CRITICAL',
          'Database RLS',
          `${rel(file)}:${idx + 1}`,
          `Política RLS abierta detectada sin justificación explícita: ${trimmed}`
        );
      }
    }
  });
}
if (sqlIssues === 0) {
  addPass(`Escaneo SQL RLS en ${sqlFiles.length} archivo(s) (0 políticas abiertas USING (true) / WITH CHECK (true))`);
}

// -----------------------------------------------------------------------------
// CHECK 6: DEFENSIVE CONTROLS PRESENCE (CSV FORMULA INJECTION & MAGIC BYTES)
// -----------------------------------------------------------------------------
const formatterPath = path.join(ROOT, 'src', 'utils', 'reportFormatter.ts');
const validatorPath = path.join(ROOT, 'src', 'utils', 'fileValidator.ts');
if (
  !fs.existsSync(formatterPath) ||
  !/\[=\+\\-@\t\r\]|\[=\+\-@\t\r\]|\[=\\+\-@\t\r\]|\^\[=\+\\-@/.test(
    fs.readFileSync(formatterPath, 'utf8')
  )
) {
  addFinding(
    'GATE-CSV',
    'HIGH',
    'CSV Formula Injection',
    'src/utils/reportFormatter.ts',
    'No se detectó sanitización anti-Formula Injection (=, +, -, @) en sanitizeCsvCell.'
  );
} else {
  addPass('Protección CSV/Excel Formula Injection verificada en reportFormatter.ts');
}

if (
  !fs.existsSync(validatorPath) ||
  !/detectImageMagicBytes/.test(fs.readFileSync(validatorPath, 'utf8'))
) {
  addFinding(
    'GATE-UPLOAD',
    'HIGH',
    'File Upload Validation',
    'src/utils/fileValidator.ts',
    'No se detectó validación binaria (magic bytes) en fileValidator.ts.'
  );
} else {
  addPass('Validación de imágenes por extensión, MIME y magic bytes verificada en fileValidator.ts');
}

// -----------------------------------------------------------------------------
// CHECK 7: SUPPLY CHAIN — `npm audit --omit=dev --json` (NO HIGH / CRITICAL)
// -----------------------------------------------------------------------------
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const auditProc = spawnSync(npmCmd, ['audit', '--omit=dev', '--json'], {
  cwd: ROOT,
  encoding: 'utf8',
  shell: process.platform === 'win32',
});

if (auditProc.error) {
  addFinding(
    'GATE-NPM',
    'HIGH',
    'Supply Chain',
    'package-lock.json',
    `No se pudo ejecutar npm audit: ${auditProc.error.message}`
  );
} else {
  try {
    const rawJson = (auditProc.stdout || '').trim();
    const parsed = rawJson ? JSON.parse(rawJson) : null;
    const vulns = parsed?.metadata?.vulnerabilities ?? {};
    const high = Number(vulns.high ?? 0);
    const critical = Number(vulns.critical ?? 0);
    if (high > 0 || critical > 0) {
      addFinding(
        'GATE-NPM',
        'CRITICAL',
        'Supply Chain',
        'package-lock.json',
        `npm audit --omit=dev reportó ${critical} crítica(s) y ${high} alta(s).`
      );
    } else {
      addPass(`npm audit --omit=dev limpio (0 críticas, 0 altas, ${Number(vulns.moderate ?? 0)} moderadas)`);
    }
  } catch (err) {
    addFinding(
      'GATE-NPM',
      'HIGH',
      'Supply Chain',
      'package-lock.json',
      `Error al analizar salida JSON de npm audit: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

// -----------------------------------------------------------------------------
// REPORT OUTPUT
// -----------------------------------------------------------------------------
console.log('\n======================================================================');
console.log('  SCHIVO 360 — ZERO TRUST SECURITY AUDIT GATE');
console.log('======================================================================');
for (const p of passes) {
  console.log(`  [PASS] ${p}`);
}

if (findings.length > 0) {
  console.error('\n  [FAIL] Hallazgos bloqueantes detectados:\n');
  for (const f of findings) {
    console.error(`  - [${f.severity}] ${f.id} (${f.category}) -> ${f.file}`);
    console.error(`      ${f.message}`);
  }
  console.error(`\nTotal hallazgos bloqueantes: ${findings.length}`);
  console.error('======================================================================\n');
  process.exit(1);
}

console.log('\n  RESULTADO: 0 hallazgos bloqueantes. Puerta de seguridad APROBADA.');
console.log('======================================================================\n');
process.exit(0);
