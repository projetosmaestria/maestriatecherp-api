<?php
// Grava no front (container) uma sessão do CodeIgniter já logada, igual à criada por Auth::check.
// Uso (dentro do container): php sessao.php SID TOKEN [usuario_id] [nome] [supervisor S/N] [modulo]
[$_, $sid, $token] = $argv;
$id = (int) ($argv[3] ?? 1);
$nome = $argv[4] ?? 'Demonstração';
$supervisor = ($argv[5] ?? 'S') === 'S' ? 'S' : 'N';
$modulo = $argv[6] ?? '1';
$dados = [
  '__ci_last_regenerate' => time(),
  'logged_in' => true,
  'user_data' => ['id' => $id, 'nome' => $nome, 'tipo' => 'V', 'cpf' => '', 'supervisor' => $supervisor, 'restrito' => false, 'pag_unica' => false, 'departamento_id' => null, 'permissoes' => []],
  'token' => $token,
  'mobile' => null,
  'modulo' => $modulo,
];
$txt = '';
foreach ($dados as $k => $v) $txt .= $k . '|' . serialize($v);
$arq = '/var/www/html/writable/session/ci_session' . $sid;
file_put_contents($arq, $txt);
chown($arq, 'www-data');
echo "ok\n";
