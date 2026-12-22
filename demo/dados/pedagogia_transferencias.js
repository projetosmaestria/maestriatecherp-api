// Pedagogia > Transferências: depois de pedagogia_avaliacoes.js.
// Pela API (com auditoria, como na tela): duas transferências entre turmas do mesmo curso e pacote.
//   - Contrato 449, da manhã para a noite (que ainda vai começar): pode ser desfeita.
//   - Contrato 457, do sábado para a manhã: por SQL o aluno entra na última chamada lançada da manhã (presente), o
//     que bloqueia o "Desfazer" (mostra a mensagem real da API). A observação dela é alterada depois (histórico).
// Sozinho: node demo/dados/pedagogia_transferencias.js
const u = require('./util');

// [contrato, turma de origem, turma de destino, dias atrás, observação]
const TRANSFERENCIAS = [
  [449, 'Informática completa - manhã', 'Informática completa - noite', 2, 'Começou a trabalhar de manhã e pediu para estudar à noite.'],
  [457, 'Informática completa - sábado', 'Informática completa - manhã', 5, 'Mudou o horário de trabalho e passou a ter as manhãs livres.'],
];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('pedagogico', 'contrato_turma'))) return 0;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('pedagogico', 'contrato_turma')} WHERE SITUACAO = 'False' AND IFNULL(LIG_ID_TURMA_DESTINO, 0) <> 0`);
  if (ja.qtd > 0) {
    const aviso = 'Pedagogia (transferências): já existem transferências no banco demo; gere as turmas de novo para recriá-las';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  if (!ctx) await u.prepararApi();

  const turma = async (descricao) => {
    const [t] = await u.sql(`SELECT ID_TURMA id FROM ${T('pedagogico', 'turma')} WHERE DESCRICAO = ? LIMIT 1`, [descricao]);
    return t ? t.id : 0;
  };
  let feitas = 0;
  const codigos = [];
  for (const [contrato, origem, destino, dias, obs] of TRANSFERENCIAS) {
    const idOrigem = await turma(origem);
    const idDestino = await turma(destino);
    if (!idOrigem || !idDestino) continue;
    const [linha] = await u.sql(`SELECT ID_CONTROLE id FROM ${T('pedagogico', 'contrato_turma')} WHERE LIG_ID_CONTRATO = ? AND LIG_ID_TURMA_ORIGEM = ? AND SITUACAO = 'True' LIMIT 1`,
      [contrato, idOrigem]);
    if (!linha) continue;
    const r = await u.api('POST', '/turma_transferencia', { controle: linha.id, destino: idDestino, data: u.dia(-dias), obs, confirmar: true }, { tolerar: true });
    if (!r) continue;
    feitas += 1;
    codigos.push({ codigo: u.idDe(r), contrato, destino: idDestino });
  }

  // Transferência bloqueada para desfazer: o aluno já está na última chamada lançada da turma de destino
  const bloqueada = codigos.find((c) => c.contrato === 457);
  if (bloqueada) {
    const [pauta] = await u.sql(`SELECT ID_PAUTA id FROM ${T('pedagogico', 'pauta')} WHERE LIG_ID_TURMA = ? AND SITUACAO_PAUTA = 'True' ORDER BY AULA_DATA DESC LIMIT 1`, [bloqueada.destino]);
    const [orc] = await u.sql(`SELECT CLIENTE aluno FROM ${T('principal', 'cad_orca')} WHERE CODIGO = ?`, [bloqueada.contrato]);
    if (pauta && orc) {
      await u.sql(`INSERT INTO ${T('pedagogico', 'pauta_aula')} (LIG_ID_CONTRATO, LIG_ID_PAUTA, LIG_ID_ALUNO, PRESENCA, FALTA_JUSTIFICADA, REPOSICAO)
        VALUES (?, ?, ?, 'True', 'False', 'False')`, [bloqueada.contrato, pauta.id, orc.aluno]);
    }
    // Alteração (para o histórico): a observação ganhou um complemento
    await u.api('PUT', `/turma_transferencia/${bloqueada.codigo}`, { obs: 'Mudou o horário de trabalho e passou a ter as manhãs livres. Combinou repor as aulas de Gráficos.' }, { tolerar: true });
  }

  if (ctx && ctx.contagem) ctx.contagem['Pedagogia: transferências entre turmas'] = feitas;
  return feitas;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    const qtd = await gerar();
    console.log(`Pedagogia: ${qtd} transferências`);
    if (u.falhas.length) console.log(u.falhas.join('\n'));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
