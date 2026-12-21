// Previsão de viagem do orçamento (chamado 51693): parâmetro ligado, tipos de veículo com valor por km (um inativo),
// capacidade por tipo de veículo do cimento (produto 1) e da argamassa (produto 2) e um orçamento em aberto do
// cliente 2 com a previsão CIF a 110 km (3 carretas + 1 truck, sobra no veículo menor), gravado pela API.
// Etapa 2 (faturamento): os veículos 1 e 2 ganham tipo (carreta e truck) e um pedido aprovado do cliente 3 com previsão
// FOB de 1 truck e a placa do truck, com os itens separados, para faturar em duas notas: a 2ª passa das viagens previstas.
// Etapa 3 (conta a pagar do frete): plano "Fretes sobre vendas" no parâmetro da empresa 1, o truck com a transportadora
// fictícia 19 como proprietária e um pedido CIF aprovado do cliente 4 com previsão de 2 trucks, para faturar e ver o título.
// Reexecutável: reaproveita os tipos pela descrição e só cria o orçamento se o cliente 2 ainda não tiver um com previsão
// (o pedido FOB é achado pela marca nas observações).
const u = require('./util');

const MARCA_FOB = 'Demo: previsão de viagem FOB';
const MARCA_FRETE = 'Demo: conta a pagar do frete';

const TIPOS = [
  { descricao: 'CARRETA LS', valor_km: 17, ativo: 'S', cargas: { 1: 140, 2: 1200 } },
  { descricao: 'TRUCK', valor_km: 12.5, ativo: 'S', cargas: { 1: 76, 2: 650 } },
  { descricao: 'VANDERLEIA', valor_km: 20, ativo: 'N', cargas: {} },
];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'previsao_viagem_orcamento'))) {
    ctx.avisos.push('Previsão de viagem: tabelas do desktop ausentes (rode o script_previsao_viagem.sql).');
    return;
  }
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET PREVISAO_VIAGENS = 'S'`);

  const ids = {};
  for (const tipo of TIPOS) {
    const [ja] = await u.sql(`SELECT ID FROM ${T('publico', 'cad_tipoveiculo')} WHERE DESCRICAO = ?`, [tipo.descricao]);
    if (ja) ids[tipo.descricao] = ja.ID;
    else {
      // Criado ativo (a capacidade só aceita tipo ativo) e inativado depois, para o histórico ter a alteração
      const r = await u.api('POST', '/tipo_veiculos', { descricao: tipo.descricao, valor_km: tipo.valor_km, ativo: 'S' });
      ids[tipo.descricao] = u.idDe(r);
    }
  }
  for (const produto of [1, 2]) {
    const cargas = TIPOS.filter((t) => t.cargas[produto]).map((t) => ({ tipo_veiculo_id: ids[t.descricao], quantidade: t.cargas[produto] }));
    await u.api('PUT', `/produto/${produto}/cargas`, { cargas }, { tolerar: true });
  }
  for (const tipo of TIPOS.filter((t) => t.ativo === 'N')) {
    await u.api('PUT', `/tipo_veiculos/${ids[tipo.descricao]}`, { descricao: tipo.descricao, valor_km: tipo.valor_km, ativo: 'N' }, { tolerar: true });
  }

  const [orc] = await u.sql(`SELECT c.CODIGO FROM ${T('principal', 'cad_orca')} c
    JOIN ${T('principal', 'previsao_viagem_orcamento')} p ON p.ORCAMENTO_ID = c.CODIGO WHERE c.CLIENTE = 2 LIMIT 1`).catch(() => []);
  if (!orc) {
    await u.api('POST', '/pedidos_venda', {
      tipo: 1, filial_id: 1, cliente_id: 2, vendedor_id: 1, setor_id: 1,
      observacoes: 'Entrega na obra em duas etapas (orçamento fictício do ambiente demo).',
      produtos: [
        { sequencia: 1, produto: 1, quantidade: 300, unitario: 41.23, desconto: 0 },
        { sequencia: 2, produto: 2, quantidade: 1300, unitario: 17.55, desconto: 0 },
      ],
      previsao_viagem: {
        km: 110, modalidade: 'CIF', com_cte: 'S', veiculo_menor: 'S', quantidade_parcelas: 2, dias_primeira: 30,
        formato: 'INTERVALO_PARCELAS', dia_intervalo: 30, data_base: 'DATA_CADASTRO', observacoes: 'Descarga com munck no local.',
      },
    }, { tolerar: true });
  }

  // Veículos com tipo (a trava do faturamento acha o tipo pela placa da nota)
  await u.sql(`UPDATE ${T('publico', 'cad_veic')} SET TIPO_VEICULO_ID = ? WHERE CODIGO = 1`, [ids['CARRETA LS']]);
  await u.sql(`UPDATE ${T('publico', 'cad_veic')} SET TIPO_VEICULO_ID = ? WHERE CODIGO = 2`, [ids.TRUCK]);
  const [truck] = await u.sql(`SELECT TRIM(PLACA) PLACA FROM ${T('publico', 'cad_veic')} WHERE CODIGO = 2`);

  const [fob] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE OBSERVACOES LIKE ?`, [`${MARCA_FOB}%`]);
  if (!fob && truck) {
    const r = await u.api('POST', '/pedidos_venda', {
      tipo: 1, filial_id: 1, cliente_id: 3, vendedor_id: 1, setor_id: 1, forma_pagamento_id: 1, placa_veiculo: truck.PLACA, estado_veiculo: 'SC',
      observacoes: `${MARCA_FOB}: entrega em uma viagem de truck, frete cobrado à parte.`,
      produtos: [
        { sequencia: 1, produto: 1, quantidade: 60, unitario: 41.23, desconto: 0 },
        { sequencia: 2, produto: 2, quantidade: 100, unitario: 17.55, desconto: 0 },
      ],
      previsao_viagem: {
        km: 110, modalidade: 'FOB', com_cte: 'N', veiculo_menor: 'S', quantidade_parcelas: 1, dias_primeira: 30,
        formato: 'INTERVALO_PARCELAS', dia_intervalo: 30, data_base: 'DATA_CADASTRO', observacoes: 'Frete pago pelo cliente na entrega.',
      },
    }, { tolerar: true });
    const codigo = u.idDe(r);
    if (codigo) {
      // Itens separados (a transação de venda do demo fatura só o separado) e o pedido aprovado
      await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QTDE_SEPARADA = QUANTIDADE WHERE ORCAMENTO = ?`, [codigo]);
      await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET SIT_SEPAR = 'I' WHERE CODIGO = ?`, [codigo]);
      const { finalizar } = require('./pedidos_venda');
      if (!(await finalizar(codigo, { indice: codigo - 1, forma: 1, cadastro: u.dia(0) }))) ctx.avisos.push(`Previsão de viagem: o pedido FOB ${codigo} não foi aprovado.`);
    }
  }

  // Etapa 3: conta a pagar do frete (só com o script_previsao_viagem_frete_pagar.sql)
  const [colFrete] = await u.sql(`SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'frete_pagar_plano'`, [T('principal', 'empresa_parametros').split('.')[0].replace(/`/g, '')]);
  if (!Number(colFrete && colFrete.n)) ctx.avisos.push('Conta a pagar do frete: rode o script_previsao_viagem_frete_pagar.sql.');
  else {
    let [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE NOME = 'Fretes sobre vendas'`);
    if (!plano) {
      // Copia a conta analítica de despesa "Frete sobre compras" (mesmo grupo e tipo) com outro nome e código
      await u.sql(`INSERT INTO ${T('principal', 'plano_financeiro')} (CODIGO, NOME, PLANO_CONTAS, TIPO, SUPERIOR, COD_CONTABIL, TIPO_CONTA, ATIVO, COD_RELACIONAL, TOTAL_RESULT, RECEITA_DESPESA, ID_CONTA_TITULAR, DATA_CADASTRO)
        SELECT m.mx + 1, 'Fretes sobre vendas', PLANO_CONTAS, TIPO, SUPERIOR, CONCAT(COD_CONTABIL, '1'), TIPO_CONTA, 'S', COD_RELACIONAL, TOTAL_RESULT, 'D', ID_CONTA_TITULAR, CURDATE()
        FROM ${T('principal', 'plano_financeiro')} JOIN (SELECT MAX(CODIGO) mx FROM ${T('principal', 'plano_financeiro')}) m WHERE NOME = 'Frete sobre compras' LIMIT 1`);
      [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE NOME = 'Fretes sobre vendas'`);
    }
    if (plano) {
      await u.sql(`INSERT INTO ${T('principal', 'empresa_parametros')} (empresa_id, frete_pagar_plano, frete_pagar_dias_vencimento) VALUES (1, ?, 30)
        ON DUPLICATE KEY UPDATE frete_pagar_plano = VALUES(frete_pagar_plano), frete_pagar_dias_vencimento = VALUES(frete_pagar_dias_vencimento)`, [plano.CODIGO]);
    }
    await u.sql(`UPDATE ${T('publico', 'cad_veic')} SET VEICULO_PROPRIETARIO_ID = 19 WHERE CODIGO = 2`);
    const [ja] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE OBSERVACOES LIKE ?`, [`${MARCA_FRETE}%`]);
    if (!ja && truck) {
      const r = await u.api('POST', '/pedidos_venda', {
        tipo: 1, filial_id: 1, cliente_id: 4, vendedor_id: 1, setor_id: 1, forma_pagamento_id: 1, placa_veiculo: truck.PLACA, estado_veiculo: 'SC',
        observacoes: `${MARCA_FRETE}: duas viagens de truck, frete junto com o produto.`,
        produtos: [{ sequencia: 1, produto: 1, quantidade: 120, unitario: 41.23, desconto: 0 }],
        previsao_viagem: {
          km: 80, modalidade: 'CIF', com_cte: 'N', veiculo_menor: 'S', quantidade_parcelas: 1, dias_primeira: 30, escolhas: { 1: ids.TRUCK },
          formato: 'INTERVALO_PARCELAS', dia_intervalo: 30, data_base: 'DATA_CADASTRO', observacoes: 'Duas viagens de truck.',
        },
      }, { tolerar: true });
      const codigo = u.idDe(r);
      if (codigo) {
        await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QTDE_SEPARADA = QUANTIDADE WHERE ORCAMENTO = ?`, [codigo]);
        await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET SIT_SEPAR = 'I' WHERE CODIGO = ?`, [codigo]);
        const { finalizar } = require('./pedidos_venda');
        if (!(await finalizar(codigo, { indice: codigo - 1, forma: 1, cadastro: u.dia(0) }))) ctx.avisos.push(`Conta a pagar do frete: o pedido ${codigo} não foi aprovado.`);
      }
    }
  }
  ctx.contagem['Previsão de viagem: tipos de veículo'] = TIPOS.length;
}

module.exports = { gerar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log('Previsão de viagem:', ctx.contagem, ctx.avisos.join(' | '));
    await u.fechar();
  })().catch((e) => { console.error(e); process.exit(1); });
}
