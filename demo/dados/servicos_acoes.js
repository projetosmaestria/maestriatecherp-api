// Serviços > "Mais ações" (Venda e Faturamento > Cadastros > Serviços), com dados fictícios para os prints e os testes:
//   - "Fornecedores deste serviço": fornecedores vinculados aos serviços 1 a 3 (for_serv), gravados pela API
//     (POST /servico_cadastro/:id/fornecedores) e um deles alterado (PUT), para o histórico do serviço ter as mudanças;
//   - "Fornecedores deste serviço (baseado nas últimas compras)": notas de compra com os serviços 1 a 3 de quatro
//     prestadores ao longo de 12 meses, mais uma nota cancelada (não aparece na lista);
//   - "Clientes que compraram este serviço": já vêm das notas de serviço de servicos_analise.js e das vendas.
// As notas vão direto por SQL (não há gravação de nota de compra pela API), marcadas em OBSERVACOES para a reexecução.
const u = require('./util');

const MARCA = 'demo:servicos_acoes';
const COMPRADOR = 3; // Rafael Tavares
const TRANSACAO_COMPRA = 2; // Compra para revenda (filial 1)
const r2 = (v) => Math.round(v * 100) / 100;

// [fornecedor, serviço, dias atrás, quantidade, unitário]
const COMPRAS = [
  [27, 1, -20, 16, 92], [27, 1, -95, 10, 90], [27, 1, -210, 8, 85],
  [2, 1, -60, 12, 98], [2, 1, -300, 6, 94],
  [6, 1, -150, 20, 88],
  [4, 2, -12, 24, 112], [4, 2, -130, 18, 108],
  [13, 2, -45, 10, 118], [13, 2, -240, 14, 115],
  [27, 3, -30, 1, 420], [27, 3, -180, 2, 400],
  [15, 3, -75, 1, 455],
];
const CANCELADA = [6, 1, -8, 30, 80];

// Vínculos [fornecedor, serviço, código no fornecedor, dias da última compra, último custo]
const VINCULOS = [
  [27, 1, 'MO-HID-01', -20, 92], [2, 1, 'HT-INST', -60, 98], [6, 1, '', -150, 88],
  [4, 2, 'BE-ELET', -12, 112], [13, 2, 'LUM-INST', -45, 118],
  [27, 3, 'MO-ESQ', -30, 420], [15, 3, '', -75, 455],
];

async function apagarAnteriores() {
  const T = u.T;
  const notas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.c);
  if (notas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'mvto_servicos')} WHERE CHAVE_MVTO IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [notas]);
  }
}

async function gerar(ctx) {
  const T = u.T;
  await apagarAnteriores();
  const servicos = new Set((await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_serv')} WHERE CODIGO IN (1, 2, 3)`)).map((l) => Number(l.c)));
  const fornecedores = new Set((await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE CODIGO IN (2, 4, 6, 13, 15, 27)`)).map((l) => Number(l.c)));
  if (servicos.size < 3 || fornecedores.size < 6) {
    if (ctx && ctx.avisos) ctx.avisos.push('Serviços (Mais ações): a base demo precisa dos serviços 1 a 3 e dos fornecedores 2, 4, 6, 13, 15 e 27.');
    return { qtd: 0 };
  }

  const [serie] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} WHERE FILIAL = 1 ORDER BY CODIGO LIMIT 1`);
  let numero = 88000 + Number((await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'cad_nf')}`))[0].q);
  const nota = async ([fornecedor, servico, dias, qtd, unit], cancelada = 'N') => {
    const data = u.dia(dias);
    const total = r2(qtd * unit);
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = 1, SERIE = ?, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'F', CODIGO_CLI_FOR = ?,
        DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N', TOTAL_PRODUTOS = 0, TOTAL_SERVICOS = ?, TOTAL_NF = ?,
        VEND1 = ?, CANCELADA = ?, OBSERVACOES = ?`,
      [serie ? serie.CODIGO : 1, numero++, TRANSACAO_COMPRA, fornecedor, data, data, data, total, total, COMPRADOR, cancelada, MARCA]);
    await u.sql(`INSERT INTO ${T('principal', 'mvto_servicos')} SET CHAVE_MVTO = ?, ITEM = 1, SERVICO = ?, COMPLEMENTO = '', QUANTIDADE = ?, VALOR_UNITARIO = ?,
        VALOR_DESCONTO = 0, TOTAL = ?, CFOP = '1.933', DATA_MVTO = ?, PRECO_TABELA = ?, CUSTO_MEDIO = ?, ULT_CUSTO = ?, CANCELADA = ?, VEIO_PED = 'N'`,
      [r.insertId, servico, qtd, unit, total, data, unit, unit, unit, cancelada]);
  };
  for (const c of COMPRAS) await nota(c);
  await nota(CANCELADA, 'S');

  // Vínculos pela API (o histórico do serviço registra cada um); o que já existir (ex.: solicitacoes_servico.js) é alterado
  const existentes = new Set((await u.sql(`SELECT CONCAT(FORNECEDOR, ':', SERVICO) k FROM ${T('principal', 'for_serv')} WHERE SERVICO IN (1, 2, 3)`)).map((l) => l.k));
  for (const [fornecedor, servico, codigo, dias, custo] of VINCULOS) {
    const corpo = { codigo_fornecedor: codigo, ultima_compra: u.dia(dias), ultimo_custo: custo };
    if (existentes.has(`${fornecedor}:${servico}`)) await u.api('PUT', `/servico_cadastro/${servico}/fornecedores/${fornecedor}`, corpo, { tolerar: true });
    else await u.api('POST', `/servico_cadastro/${servico}/fornecedores`, { ...corpo, fornecedor }, { tolerar: true });
  }
  // Uma alteração depois do vínculo (novo custo negociado), para o histórico mostrar o antes e o depois
  await u.api('PUT', '/servico_cadastro/1/fornecedores/2', { codigo_fornecedor: 'HT-INST', ultima_compra: u.dia(-60), ultimo_custo: 96.5 }, { tolerar: true });

  // Rafael (3) consulta os serviços (013.01) sem as consultas do menu (013.06/013.07): print do "Acesso Negado"
  await u.api('POST', '/permissoes', { colaborador: 3, permissoes: ['013.01'] }, { tolerar: true });

  const qtd = COMPRAS.length + 1 + VINCULOS.length;
  if (ctx && ctx.contagem) ctx.contagem['Serviços (Mais ações)'] = qtd;
  return { qtd };
}

module.exports = { gerar, MARCA };
