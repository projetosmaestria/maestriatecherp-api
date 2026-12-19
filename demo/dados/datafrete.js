// Datafrete (cotação de fretes): integração da empresa 1 ligada ao simulador (demo/datafrete_simulado.js, porta 3084 —
// nada sai da máquina), com as características de largura, altura e comprimento (a "Altura" é criada se faltar).
//   - "Código no Datafrete" em duas transportadoras fictícias (51 e 31); a tabela 77 do simulador fica sem fornecedor,
//     para o modal mostrar a opção que não pode ser escolhida;
//   - peso, volumes e medidas (em centímetros) nos produtos 1 a 8; os demais ficam sem medidas, para o aviso de
//     "corrija o cadastro dos produtos" ao cotar com eles.
// A configuração é gravada pela API duas vezes (desligada e depois ligada), para o histórico ter uma alteração.
// Sozinho: node demo/dados/datafrete.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const SIM = `http://127.0.0.1:${process.env.PORTA_DATAFRETE || 3084}`;
const TRANSPORTADORAS = [{ codigo: 19, tabela: 51 }, { codigo: 20, tabela: 31 }];
// produto → [peso kg, volumes, largura cm, altura cm, comprimento cm]
const MEDIDAS = {
  1: [50, 1, 40, 12, 60], 2: [20, 1, 30, 10, 45], 3: [20, 1, 30, 10, 45], 4: [1, 1, 10, 5, 15],
  5: [20, 1, 30, 10, 50], 6: [25, 1, 35, 15, 55], 7: [25, 1, 35, 15, 55], 8: [12, 1, 14, 19, 39],
};

async function caracteristica(descricao) {
  const T = u.T;
  const [c] = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'caracteristicas')} WHERE DESCRICAO = ? ORDER BY CODIGO LIMIT 1`, [descricao]);
  if (c) return Number(c.codigo);
  const r = await u.sql(`INSERT INTO ${T('publico', 'caracteristicas')} (DESCRICAO, UNIDADE, TIPO) VALUES (?, 'CM', 'NUMERO')`, [descricao]);
  return Number(r.insertId);
}

async function limpar() {
  const T = u.T;
  if (await u.existeTabela('principal', 'integracao_datafrete')) await u.sql(`DELETE FROM ${T('principal', 'integracao_datafrete')}`);
  await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET DATAFRETE_ID = NULL WHERE DATAFRETE_ID IS NOT NULL`);
}

async function gerar(ctx) {
  const T = u.T;
  const avisar = (aviso) => { if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso); };
  if (!(await u.existeTabela('principal', 'integracao_datafrete'))) { avisar('Datafrete: a tabela integracao_datafrete não existe no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_datafrete')}`);
  if (existe.qtd > 0) { avisar('Datafrete: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try { await fetch(`${SIM}/_simulador/reiniciar`, { method: 'POST' }); } catch (e) {
    avisar(`Datafrete: simulador fora do ar em ${SIM} (rode demo/subir.sh)`);
    return 0;
  }
  if (!ctx || !ctx.avisos) await u.prepararApi();

  const largura = await caracteristica('Largura');
  const altura = await caracteristica('Altura');
  const comprimento = await caracteristica('Comprimento');

  for (const [produto, [peso, volumes, l, a, c]] of Object.entries(MEDIDAS)) {
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET peso = ?, VOLUMES = ? WHERE CODIGO = ?`, [peso, volumes, Number(produto)]);
    for (const [carac, valor] of [[largura, l], [altura, a], [comprimento, c]]) {
      await u.sql(`INSERT INTO ${T('publico', 'carac_prod')} (PRODUTO, CARAC, VALOR) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE VALOR = VALUES(VALOR)`,
        [Number(produto), carac, `${valor},0000000`]);
    }
  }
  for (const t of TRANSPORTADORAS) await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET DATAFRETE_ID = ? WHERE CODIGO = ?`, [t.tabela, t.codigo]);

  const simulador = require('../datafrete_simulado');
  await u.api('PUT', '/empresa/1/integracao_datafrete', {
    ativo: 'N', url: SIM, token: simulador.TOKEN, sku: 'CODIGO', ordem: 'MENOR_PRAZO', unidade: 'CENTIMETRO', largura, altura, comprimento,
  });
  await u.api('PUT', '/empresa/1/integracao_datafrete', { ativo: 'S', ordem: 'MENOR_VALOR' });

  // Orçamento em aberto do cliente 2 com poucos itens dos produtos com medidas, para os prints do "Cotar frete"
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'cad_orca')} WHERE TIPO = '1' AND SITUACAO = 'EA' AND CAST(OBSERVACOES AS CHAR) LIKE 'Entrega na obra (fictícia)%'`);
  if (!ja.qtd) {
    const [setor] = await u.sql(`SELECT SETOR s FROM ${T('principal', 'cad_orca')} WHERE FILIAL = 1 AND SETOR > 0 LIMIT 1`);
    await u.api('POST', '/pedidos_venda', {
      tipo: 1, filial_id: 1, cliente_id: 2, vendedor_id: 2, setor_id: setor ? setor.s : 0, forma_pagamento_id: 3, contato: 'Obras',
      produtos: [{ produto: 4, quantidade: 6 }, { produto: 2, quantidade: 4 }, { produto: 1, quantidade: 8 }],
      observacoes: 'Entrega na obra (fictícia): cotar o frete antes de fechar.',
    }, { tolerar: true });
  }

  if (ctx && ctx.contagem) ctx.contagem['Datafrete (transportadoras/produtos com medidas)'] = `${TRANSPORTADORAS.length}/${Object.keys(MEDIDAS).length}`;
  else console.log('Datafrete: integração da empresa 1 ligada ao simulador');
  return 1;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Datafrete: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
