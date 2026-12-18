// Previsão de viagem do orçamento (chamado 51693): parâmetro ligado, tipos de veículo com valor por km (um inativo),
// capacidade por tipo de veículo do cimento (produto 1) e da argamassa (produto 2) e um orçamento em aberto do
// cliente 2 com a previsão CIF a 110 km (3 carretas + 1 truck, sobra no veículo menor), gravado pela API.
// Reexecutável: reaproveita os tipos pela descrição e só cria o orçamento se o cliente 2 ainda não tiver um com previsão.
const u = require('./util');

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
  ctx.contagem['Previsão de viagem: tipos de veículo'] = TIPOS.length;
}

module.exports = { gerar };
