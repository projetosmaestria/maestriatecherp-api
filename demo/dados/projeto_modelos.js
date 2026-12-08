// Modelos de projeto (gestão de projetos, etapa 5), gravados pela API como a Carla, para o histórico ser real:
//  - "Modelo: implantação de loja": o projeto "Implantação das lojas do Norte do Paraná" (tarefas de ./projeto_tarefas)
//    salvo como modelo (atividades, tarefas, subtarefas, marco, dependências, auxiliares e interessados; sem a tarefa
//    cancelada e sem valores financeiros);
//  - "Implantação da loja de Cianorte": projeto criado a partir do modelo, começando daqui a 30 dias, para um cliente
//    fictício, com a Juliana trocada pelo Marcos (aparece "Criado a partir do modelo" no cadastro e na prévia).
// Permissões: Carla (2) com a 1023.01 (consultar), 1023.02 (novo) e 1023.06 (modelos de projeto).
// Reexecutável: o modelo e o projeto só são criados se ainda não existirem. Avulso: node demo/dados/projeto_modelos.js
const u = require('./util');
const { como } = require('./projeto_horas');

const ORIGEM = 'Implantação das lojas do Norte do Paraná';
const MODELO = 'Modelo: implantação de loja';
const NOVO = 'Implantação da loja de Cianorte';
const [CARLA, RAFAEL, JULIANA, MARCOS] = [2, 3, 4, 5];

async function gerar(ctx) {
  const T = u.T;
  const [coluna] = await u.sql(`SHOW COLUMNS FROM ${T('publico', 'projeto')} LIKE 'MODELO_ORIGEM_ID'`);
  if (!coluna) {
    ctx.avisos.push('Modelos de projeto: rode api/scripts_banco/script_projetos_modelos.sql na base demo.');
    return 0;
  }
  const [origem] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? LIMIT 1`, [ORIGEM]);
  if (!origem) { ctx.avisos.push(`Modelos de projeto: projeto "${ORIGEM}" não encontrado (rode antes ./projetos e ./projeto_tarefas).`); return 0; }

  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR IN (?, ?, ?, ?) AND OPCOES = '1023.06'`, [CARLA, RAFAEL, JULIANA, MARCOS]);
  await u.inserir('principal', 'permissoes', [{ VENDEDOR: CARLA, OPCOES: '1023.06' }]);
  for (const p of ['1023.01', '1023.02']) await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (?, ?)`, [CARLA, p]);

  let [modelo] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? AND MODELO = 'S' LIMIT 1`, [MODELO]);
  if (!modelo) {
    const r = await como(CARLA, 'POST', `/projeto/${origem.c}/salvar_modelo`, { descricao: MODELO });
    if (r) modelo = { c: r.id_projeto };
  }
  if (modelo) {
    const [novo] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? LIMIT 1`, [NOVO]);
    const [cliente] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' ORDER BY CODIGO DESC LIMIT 1`);
    if (!novo) {
      await como(CARLA, 'POST', `/projeto/${modelo.c}/novo_do_modelo`, {
        descricao: NOVO, data_inicio: u.dia(30), cliente_id: cliente ? cliente.c : 0, pessoas: { [JULIANA]: MARCOS },
      });
    }
  }

  const [{ total }] = await u.sql(`SELECT COUNT(*) total FROM ${T('publico', 'projeto')} WHERE MODELO = 'S'`);
  ctx.contagem['Modelos de projeto'] = Number(total);
  return Number(total);
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Modelos de projeto: ${ctx.contagem['Modelos de projeto'] || 0} modelo(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
