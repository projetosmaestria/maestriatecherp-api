// Dados das ações do menu "Mais ações" e da prévia de Fornecedores, Produtos e Veículos: crédito do fornecedor,
// produtos vinculados ao fornecedor (código no fornecedor), ordens de serviço e observações de veículos.
// Tudo fictício, para os testes e os prints da wiki. Reexecutável (limpa o que esta etapa grava).
const u = require('./util');

async function gerar() {
  const T = u.T;
  const fornecedores = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 6`);
  if (!fornecedores.length) return;
  await u.sql(`DELETE FROM ${T('financeiro', 'cred_forn')}`);
  await u.sql(`DELETE FROM ${T('principal', 'for_prod')}`);

  // Crédito do fornecedor: devoluções (crédito) e uso em pagamentos (débito)
  const creditos = [];
  for (const [i, f] of fornecedores.slice(0, 3).entries()) {
    creditos.push({ FORNECEDOR: f.CODIGO, VALOR: [1250, 480.4, 2300][i], DATA: u.dia(-(90 - i * 10)), CREDITO_DEBITO: 'C',
      HISTORICO: `Crédito gerado pela devolução de mercadorias com avaria (NF ${1200 + i}).` });
    creditos.push({ FORNECEDOR: f.CODIGO, VALOR: [400, 180, 900][i], DATA: u.dia(-(40 - i * 5)), CREDITO_DEBITO: 'D',
      HISTORICO: `Crédito usado na baixa do título ${3400 + i} (abatimento).` });
  }
  await u.inserir('financeiro', 'cred_forn', creditos);
  for (const [i, f] of fornecedores.slice(0, 3).entries()) {
    await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET CREDITO = ? WHERE CODIGO = ?`, [[850, 300.4, 1400][i], f.CODIGO]);
  }

  // Produtos vinculados: produtos já comprados de cada fornecedor (notas de entrada), com o código no fornecedor
  const comprados = await u.sql(`SELECT nf.CODIGO_CLI_FOR fornecedor, m.PRODUTO produto, MAX(nf.DATA_EMISSAO) ultima, MAX(m.VALOR_UNITARIO) custo
    FROM ${T('principal', 'mvto_produtos')} m JOIN ${T('principal', 'cad_nf')} nf ON nf.CODIGO = m.CHAVE_MVTO AND nf.CLI_FOR = 'F'
    GROUP BY nf.CODIGO_CLI_FOR, m.PRODUTO`);
  await u.inserir('principal', 'for_prod', comprados.map((c, i) => ({
    FORNECEDOR: c.fornecedor, PRODUTO: c.produto, ULT_COMPRA: String(c.ultima).slice(0, 10), ULT_CUSTO: c.custo, COD_PROD: `F${String(c.fornecedor).padStart(2, '0')}-${String(1000 + c.produto + i).slice(-4)}`,
  })));

  // Veículos: ordens de serviço de manutenção (com itens) e observações
  const veiculos = await u.sql(`SELECT CODIGO, CONTROLA_MANUTENCAO controla FROM ${T('publico', 'cad_veic')} ORDER BY CODIGO LIMIT 5`);
  if (!veiculos.length || !(await u.existeTabela('publico', 'ordem_servico'))) return;
  await u.sql(`DELETE FROM ${T('publico', 'ordem_servico_item')}`);
  await u.sql(`DELETE FROM ${T('publico', 'ordem_servico')}`);
  await u.sql(`DELETE FROM ${T('publico', 'obs_vei')}`);
  const produtos = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} ORDER BY CODIGO LIMIT 8`)).map((p) => p.CODIGO);
  const servicos = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_serv')} ORDER BY CODIGO LIMIT 4`)).map((s) => s.CODIGO);
  const textos = ['Troca de óleo e filtros conforme o plano de manutenção.', 'Revisão dos freios e regulagem; pastilhas trocadas.', 'Barulho na suspensão dianteira: buchas substituídas.', 'Revisão preventiva de 50.000 km.'];
  for (const [i, v] of veiculos.slice(0, 3).entries()) {
    for (let k = 0; k < 3; k++) {
      const status = k === 0 ? (i === 0 ? 'ABERTO' : 'EM EXECUCAO') : 'FINALIZADO';
      const km = 48000 + i * 12000 - k * 5000;
      const r = await u.sql(`INSERT INTO ${T('publico', 'ordem_servico')} (DATA_ORDEM, EQUIPAMENTO_ID, KM_EQUIPAMENTO, HR_EQUIPAMENTO, DATA_SERVICO, OBSERVACOES, STATUS, DATA_EXECUCAO)
        VALUES (?, ?, ?, 0, ?, ?, ?, ?)`, [u.dia(-(k * 45 + i * 7 + 3)), v.CODIGO, km, u.dia(-(k * 45 + i * 7 + 2)), textos[(i + k) % textos.length], status, status === 'FINALIZADO' ? u.dia(-(k * 45 + i * 7)) : '0000-00-00']);
      const itens = [{ ORDEM_SERVICO_ID: r.insertId, PRODUTO_ID: produtos[(i + k) % produtos.length] || 0, SERVICO_ID: 0, MECANICO_ID: 3, FORNECEDOR_ID: 0, QUANTIDADE: 1 + k, OBSERVACOES_ITEM: '' }];
      if (servicos.length) itens.push({ ORDEM_SERVICO_ID: r.insertId, PRODUTO_ID: 0, SERVICO_ID: servicos[(i + k) % servicos.length], MECANICO_ID: 3, FORNECEDOR_ID: 0, QUANTIDADE: 1, OBSERVACOES_ITEM: '' });
      await u.inserir('publico', 'ordem_servico_item', itens);
      if (k === 1) await u.sql(`UPDATE ${T('publico', 'cad_veic')} SET ULT_KM = ?, ULT_ATENDIMENTO = ?, ULT_REVISAO = ?, ULT_KM_REV = ? WHERE CODIGO = ?`, [km + 5000, u.dia(-(i * 7 + 2)), u.dia(-(45 + i * 7)), km, v.CODIGO]);
    }
  }
  const obs = [];
  for (const [i, v] of veiculos.slice(0, 3).entries()) {
    ['Pneus dianteiros com desgaste irregular; agendar alinhamento.', 'Motorista relatou luz de injeção acesa em subida.', 'Licenciamento do ano pago.'].forEach((t, k) => obs.push({
      VEICULO: v.CODIGO, USUARIO: [1, 2, 4][k], DATA_CADASTRO: u.dia(-(k * 20 + i * 3 + 1)), HORA_CADASTRO: `${String(9 + k).padStart(2, '0')}:15:00`, OBSERVACAO: t, CONTADOR_VEICULO: 0,
    }));
  }
  await u.inserir('publico', 'obs_vei', obs);
}

module.exports = { gerar };
