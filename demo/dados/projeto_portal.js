// Gestão de projetos, etapa 7a (portal do cliente): o que o portal mostra na "Feira regional de Londrina".
//  - tarefas visíveis ao cliente: o marco "Entrega do estande", a "Montagem do estande" e a "Divulgação nas redes
//    sociais" (esta em revisão, pedindo a aprovação do cliente: aparece "Aguardando o cliente");
//  - um link ativo para a Paula Moreira (pessoa fictícia do cliente), com uma mensagem dela no projeto e a resposta da
//    equipe, as duas visíveis no portal.
// O código do link não fica guardado (só o hash): para abrir o portal, gere um código novo no Painel do projeto.
// Reexecutável: o que já existe não é criado de novo. Avulso: node demo/dados/projeto_portal.js
const u = require('./util');

const LONDRINA = 'Feira regional de Londrina';
const PESSOA = 'Paula Moreira';

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('publico', 'projeto_portal_link'))) {
    ctx.avisos.push('Portal do cliente: rode api/scripts_banco/script_projetos_portal.sql na base demo.');
    return 0;
  }
  const [projeto] = await u.sql(`SELECT ID_PROJETO id FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? LIMIT 1`, [LONDRINA]);
  if (!projeto) {
    ctx.avisos.push('Portal do cliente: gere antes o projeto da saúde (dados/projeto_saude.js).');
    return 0;
  }
  const p = projeto.id;
  const tarefas = new Map((await u.sql(`SELECT ID id, TITULO t, VISIVEL_CLIENTE v FROM ${T('publico', 'projeto_tarefa')} WHERE PROJETO_ID = ?`, [p])).map((l) => [l.t, l]));
  const marcar = async (titulo, corpo) => {
    const t = tarefas.get(titulo);
    if (t && t.v !== 'S') await u.api('PUT', `/projeto_tarefa/${t.id}`, { visivel_cliente: 'S', ...corpo }, { tolerar: true });
  };
  await marcar('Entrega do estande', {});
  await marcar('Montagem do estande', { percentual: 60 });
  await marcar('Divulgação nas redes sociais', { pede_aprovacao: 'S', situacao: 'R' });

  let criados = 0;
  const [link] = await u.sql(`SELECT ID id FROM ${T('publico', 'projeto_portal_link')} WHERE PROJETO_ID = ? AND NOME = ? LIMIT 1`, [p, PESSOA]);
  let linkId = link && Number(link.id);
  if (!linkId) {
    const r = await u.api('POST', `/projeto/${p}/portal/links`, {
      nome: PESSOA, email: 'paula.moreira@exemplo.com.br', telefone: '(43) 99876-5432', validade_dias: 90,
    });
    linkId = Number(r && r.dados && r.dados.id);
    criados += 1;
  }
  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'projeto_registro')} WHERE PROJETO_ID = ? AND VISIVEL_CLIENTE = 'S' AND TIPO = 'C'`, [p]);
  if (!Number(qtd) && linkId) {
    // Mensagem do cliente como o portal grava (sem usuário, com o link e o nome da pessoa)
    await u.sql(`INSERT INTO ${T('publico', 'projeto_registro')} (PROJETO_ID, TAREFA_ID, TIPO, EVENTO, TEXTO, USUARIO_ID, DATA_HORA, VISIVEL_CLIENTE, PORTAL_LINK_ID, AUTOR_EXTERNO)
      VALUES (?, NULL, 'C', 'comentario', ?, 0, NOW() - INTERVAL 1 DAY, 'S', ?, ?)`,
    [p, 'Bom dia! O estande vai ter tomada para a máquina de café? Precisamos confirmar com o fornecedor.', linkId, PESSOA]);
    await u.api('POST', `/projeto/${p}/portal/comentarios`, { texto: 'Bom dia, Paula! Sim: duas tomadas de 220 V no balcão. A planta atualizada vai junto com a montagem.' });
    criados += 1;
  }

  ctx.contagem['Portal do cliente (etapa 7a)'] = criados;
  return criados;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Portal do cliente: ${ctx.contagem['Portal do cliente (etapa 7a)'] || 0} item(ns) criado(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
