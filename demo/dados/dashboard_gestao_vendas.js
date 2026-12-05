// Dashboard da Gestão de Vendas (Vendas > Gestão de Vendas > Dashboard) para os prints da wiki:
//   - Parâmetros do sistema pela API: cliente ativo até 60 dias da última compra e atualização do cadastro pedida
//     depois de 90 dias sem recadastro (com títulos vencidos);
//   - carteira do vendedor Demonstração (1): os clientes dele (ativos) mais clientes sem vendedor passados para ele,
//     uns com a última compra antiga (inativos), outros que nunca compraram — um deles na mesma rede/grupo de um ativo
//     (conta como ativo) —, recadastro antigo nos que têm títulos vencidos, último contato e retornos agendados;
//   - contatos (comprador) e contatos efetuados dos clientes da carteira; frotas pela API e a quantidade de cada
//     cliente; meta do mês corrente para o vendedor.
// Pode rodar sozinho (com a API demo no ar): node demo/dados/dashboard_gestao_vendas.js — não duplica o que já existe.
const u = require('./util');

const MARCA = 'Demo: dashboard da gestão de vendas';
const VENDEDOR = 1;
const FROTAS = [['Caminhões leves', 3], ['Caminhões pesados', 2], ['Utilitários', 5]];

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;

  await u.api('PUT', '/parametros_sistema/sistema', { PRAZO_DIAS_COMPRA_CLIENTE_ATIVO: 60, DIAS_ATUALIZA_CAD_CLIE: 90 }, { tolerar: true });

  // Clientes sem vendedor passados para a carteira (só na primeira execução: os marcados pela observação de contato)
  const [{ feitos }] = await u.sql(`SELECT COUNT(*) feitos FROM ${T('publico', 'cad_clie_auditoria')} WHERE MENSAGEM LIKE ?`, [`${MARCA}%`]);
  let movidos = 0;
  if (!Number(feitos)) {
    const livres = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND VENDEDOR = 0 ORDER BY CODIGO LIMIT 8`);
    const redeAtiva = await u.sql(`SELECT REDE_GRUPO r FROM ${T('publico', 'cad_clie')} WHERE VENDEDOR = ? AND REDE_GRUPO > 0 AND ULTIMA_COMPRA > '1900-01-01' ORDER BY ULTIMA_COMPRA DESC LIMIT 1`, [VENDEDOR]);
    // Inativos: compraram há 95 a 400 dias; nunca compraram: sem data; o último entra na rede/grupo de um ativo
    const dias = [95, 140, 210, 400, null, null, null, null];
    for (let i = 0; i < livres.length; i++) {
      const ultima = dias[i] === null ? '0000-00-00' : u.dia(-dias[i]);
      const rede = i === livres.length - 1 && redeAtiva.length ? redeAtiva[0].r : 0;
      await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET VENDEDOR = ?, ULTIMA_COMPRA = ?, REDE_GRUPO = IF(? > 0, ?, REDE_GRUPO) WHERE CODIGO = ?`,
        [VENDEDOR, ultima, rede, rede, livres[i].CODIGO]);
      movidos++;
    }

    // Último contato, retorno agendado e recadastro antigo (pede a atualização onde há título vencido)
    const carteira = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND VENDEDOR = ? ORDER BY CODIGO`, [VENDEDOR]);
    for (let i = 0; i < carteira.length; i++) {
      const c = carteira[i].CODIGO;
      const contato = i % 3 === 2 ? '0000-00-00' : u.dia(-(3 + i * 4));
      const retorno = i % 4 === 0 ? `${u.dia(i % 8 === 0 ? -2 : 3 + i)} ${String(9 + (i % 8)).padStart(2, '0')}:30:00` : '0000-00-00 00:00:00';
      await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET DATA_ULT_CONTATO = ?, DATA_HORA_RETORNO = ?, DATA_RECAD = ? WHERE CODIGO = ?`,
        [contato, retorno, u.dia(-(i % 2 ? 30 : 200)), c]);
      // Contato comprador e um contato efetuado por cliente (os três primeiros com dois)
      const [{ tem }] = await u.sql(`SELECT COUNT(*) tem FROM ${T('publico', 'cli_cont')} WHERE CLIENTE = ?`, [c]);
      if (!Number(tem)) {
        const nome = u.escolher(['Aline Rocha', 'Bruno Teles', 'Cíntia Morais', 'Diego Paiva', 'Elaine Souza', 'Fábio Nunes', 'Gisele Prado']);
        await u.inserir('publico', 'cli_cont', [{ CLIENTE: c, SEQUENCIA: 1, NOME: nome, SETOR: 'Compras', CELULAR: u.celular(), TELEFONE: u.fixo(), EMAIL: u.emailDe(nome), COMPRADOR: 'S', RECEBER_CATALOGO: i % 2 ? 'S' : 'N' }]);
      }
      const canais = ['WHATSAPP', 'TELEFONE', 'EMAIL'];
      for (let k = 0; k < (i < 3 ? 2 : 1); k++) {
        await u.inserir('publico', 'cad_clie_auditoria', [{
          LIG_ID_CLIENTE: c, LIG_ID_USUARIO: VENDEDOR, REGISTRO: 'False', STATUS: canais[(i + k) % 3],
          MENSAGEM: `${MARCA}: ${k ? 'Enviado o catálogo novo e combinado retorno.' : 'Conversa sobre a reposição do mês; cliente pediu proposta.'}`,
          DATA_REGISTRO: u.dia(-(3 + i * 4 + k * 10)), HORA_REGISTRO: `${String(9 + i % 8).padStart(2, '0')}:${k ? '15' : '40'}:00`, EFETIVADO: k ? 'N' : 'S',
        }]);
      }
    }

    // Frotas pela API (histórico) e a quantidade de alguns clientes
    const ids = [];
    for (const [descricao] of FROTAS) {
      const r = await u.api('POST', '/gestao_vendas/frotas', { descricao, ativo: true }, { tolerar: true });
      const id = r && u.idDe(r, 'id', 'ID_FROTA', 'codigo');
      if (id) ids.push(id);
    }
    for (let i = 0; i < Math.min(carteira.length, 6) && ids.length; i++) {
      await u.inserir('principal', 'frotas_clientes', [{ LIG_ID_CLIENTE: carteira[i].CODIGO, LIG_ID_FROTA: ids[i % ids.length], DATA_CADASTRO: u.dia(-60), QUANTIDADE: FROTAS[i % FROTAS.length][1] + i }]);
    }
  }

  // Meta do mês corrente para o vendedor (uma vez por mês)
  const hoje = u.dia(0);
  const inicio = `${hoje.slice(0, 7)}-01`;
  const fimMes = new Date(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)), 0).toLocaleDateString('sv-SE');
  const [{ meta }] = await u.sql(`SELECT COUNT(*) meta FROM ${T('principal', 'metas')} WHERE DESCRICAO = ?`, [`${MARCA} ${inicio.slice(0, 7)}`]);
  if (!Number(meta)) {
    const id = await u.inserir('principal', 'metas', [{ DESCRICAO: `${MARCA} ${inicio.slice(0, 7)}`, DATA_INICIAL: inicio, DATA_FINAL: fimMes, LIG_ID_FILIAL: 0, ATIVO: 'S', DATA_CADASTRO: hoje }]);
    await u.inserir('principal', 'metas_vendedor', [{ LIG_ID_META: id, LIG_ID_VENDEDOR: VENDEDOR, VALOR_META: 60000 }]);
  }

  ctx.contagem['Dashboard GV: clientes na carteira'] = movidos;
  return ctx;
}

module.exports = { gerar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  (async () => {
    await u.prepararApi();
    const ctx = await gerar();
    console.log(ctx.contagem, u.falhas);
    await u.fechar();
  })().catch((e) => { console.error(e); process.exit(1); });
}
