// Contábil e Escrita > SPED > Gerar SPED PIS/COFINS (dados fictícios). O arquivo é um só por raiz do CNPJ e as empresas 1 a 22
// têm a mesma raiz com regimes diferentes, então aqui há outra pessoa jurídica:
//   - "Metalúrgica Exemplo", empresas 31 (matriz) e 32 (filial), lucro real;
//   - 2 meses atrás e mês passado: vendas tributadas, com alíquota zero e para o exterior, compras de insumo e de uso e consumo,
//     serviço e energia com crédito e um frete sem PIS/COFINS na nota;
//   - contas por CFOP, natureza da receita, saldo inicial (3 meses atrás) e lançamentos pela API;
//   - 2 meses atrás: gerado e transmitido. Mês passado: pronto para gerar.
// Reexecutável: o que já existe não é refeito. Depois de ressarcimento_st e sped_fiscal (usa as notas modelo deles).
const u = require('./util');
const { nota, copiar, digitoChave } = require('./ressarcimento_st');

const URL = '/contabil_sped_contribuicoes';
const MATRIZ = 31;
const FILIAL = 32;
const P = (t) => u.T('principal', t);
const C = (t) => u.T('publico', t);
const tolerar = { tolerar: true };
const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const mesAtras = (k) => { const [a, m] = u.dia(0).split('-').map(Number); const t = a * 12 + m - 1 - k; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const CNPJS = { [MATRIZ]: '33444555000181', [FILIAL]: '33444555000262' };
const comMascara = (c) => c.replace(/^(..)(...)(...)(....)(..)$/, '$1.$2.$3/$4-$5');

function digitos(cnpj) {
  const dv = (base) => { let p = base.length - 7; let s = 0; for (const x of base) { s += Number(x) * p--; if (p < 2) p = 9; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(cnpj.slice(0, 12));
  return cnpj.slice(0, 12) + d1 + dv(cnpj.slice(0, 12) + d1);
}

async function empresas(compra) {
  const [ja] = await u.sql(`SELECT FILIAL FROM ${P('empresas')} WHERE FILIAL = ?`, [MATRIZ]);
  if (ja) return;
  const comum = { LUCRO: 'R', REGIME_TRIBUT: 'N', CNAE: '2511-0/00', CMC: '', SUFRAMA: '', ESTADO: 'PR' };
  await copiar('principal', 'empresas', 'FILIAL = 1', { FILIAL: MATRIZ, ...comum, RAZAO_SOCIAL: 'Metalúrgica Exemplo Ltda', NOME_FANTASIA: 'Metalúrgica Exemplo', NOME_REDUZ: 'Metal. Exemplo', CNPJ: comMascara(digitos(CNPJS[MATRIZ])), INSCRICAO: '9010000031', ENDERECO: 'Avenida das Indústrias', NUMERO: '1500', BAIRRO: 'Parque Industrial', CIDADE: 'Maringá', COD_CIDADE_IBGE: 4115200 });
  await copiar('principal', 'empresas', 'FILIAL = 1', { FILIAL, ...comum, RAZAO_SOCIAL: 'Metalúrgica Exemplo Ltda', NOME_FANTASIA: 'Metalúrgica Exemplo Londrina', NOME_REDUZ: 'Metal. Ex. Lond.', CNPJ: comMascara(digitos(CNPJS[FILIAL])), INSCRICAO: '9010000032', ENDERECO: 'Rua do Aço', NUMERO: '80', BAIRRO: 'Centro', CIDADE: 'Londrina', COD_CIDADE_IBGE: 4113700 });
  await u.inserir('principal', 'usuario_filial', [MATRIZ, FILIAL].map((f) => ({ LIG_ID_USUARIO: 1, LIG_ID_FILIAL: f, PRIORIDADE: f })));
  for (const f of [MATRIZ, FILIAL]) {
    await copiar('principal', 'transacoes', 'FILIAL = 1 AND CODIGO = 2', { FILIAL: f, NATUREZA_BASE_CREDITO_SPED: null }, 'ID');
    await copiar('principal', 'transacoes', 'FILIAL = 1 AND CODIGO = 3', { FILIAL: f, NATUREZA_BASE_CREDITO_SPED: null }, 'ID');
    await copiar('principal', 'series', "FILIAL = 1 AND SERIE = '1' AND MODELO = '55' AND ORIGEM = 'P'", { FILIAL: f }, 'CODIGO');
    for (const modelo of ['55', '66', '57', '99']) await copiar('principal', 'series', `FILIAL = 1 AND CODIGO = ${compra.SERIE}`, { FILIAL: f, MODELO: modelo, MOD_SINTEGRA: modelo, ORIGEM: 'T', GERAR: 'S', SERIE: '1' }, 'CODIGO');
  }
}

const conta = async (codigo, nome) => {
  const ler = async () => (await u.sql(`SELECT CODIGO c FROM ${P('plano_contabil')} WHERE FILIAL = ? AND COD_CONTABIL = ?`, [MATRIZ, codigo]))[0];
  if (!(await ler())) await copiar('principal', 'plano_contabil', "ANA_SIN = 'A' AND TIPO_CONTA = 'R'", { CODIGO: (await u.sql(`SELECT MAX(CODIGO) + 1 c FROM ${P('plano_contabil')}`))[0].c, FILIAL: MATRIZ, COD_CONTABIL: codigo, NOME: nome, DATA_CADASTRO: '2024-01-02' }, 'ID_PLANO');
  return Number((await ler()).c);
};

/** Imposto do item: [CST, alíquota do PIS, alíquota da COFINS]. A base não tem o ICMS. */
const BASICA = ['01', 1.65, 7.6];
const CREDITO = ['50', 1.65, 7.6];
const ZERO = ['06', 0, 0];
const EXPORTACAO = ['08', 0, 0];
const SEM_CREDITO = ['70', 0, 0];

async function gravarImposto(codigo, itens, tabela = 'mvto_produtos', letra = 'P') {
  for (const [k, i] of itens.entries()) {
    const [cst, pis, cofins] = i.imposto;
    const base = pis ? r2(i.total - i.icms) : 0;
    await u.sql(`UPDATE ${P(tabela)} SET CST_PIS = ?, ALIQ_PIS = ?, CST_COFINS = ?, ALIQ_COFINS = ? WHERE CHAVE_MVTO = ? AND ITEM = ?`, [cst, pis, cst, cofins, codigo, k + 1]);
    await u.sql(`UPDATE ${P('mvto_tributos')} SET BASE_PIS = ?, VALOR_PIS = ?, BASE_COFINS = ?, VALOR_COFINS = ? WHERE CHAVE_MVTO = ? AND ITEM = ? AND PROD_SERV = ?`, [base, r2((base * pis) / 100), base, r2((base * cofins) / 100), codigo, k + 1, letra]);
  }
}

async function notas(meses, modelos, produtos, pessoas) {
  const series = {};
  for (const s of await u.sql(`SELECT CODIGO, FILIAL, MODELO, ORIGEM FROM ${P('series')} WHERE FILIAL IN (?)`, [[MATRIZ, FILIAL]])) series[`${s.FILIAL}${s.ORIGEM}${s.MODELO}`] = s.CODIGO;
  const item = (produto, quantidade, preco, icms, cfop, imposto, cst = '000') => { const total = r2(quantidade * preco); return { produto, quantidade, preco, total, cst, cfop, base: icms ? total : 0, icms: r2((total * icms) / 100), baseSt: 0, st: 0, imposto }; };
  const gravar = async (filial, saida, numero, data, pessoa, itens, extra = {}, modelo = '55') => {
    const n = await nota({ modelo: saida ? modelos.venda : modelos.compra, transacao: saida ? 3 : 2, numero, data, cnpj: saida ? digitos(CNPJS[filial]) : pessoa.cnpj, filial, itens,
      cabecalho: { SERIE: series[`${filial}${saida ? 'P' : 'T'}${modelo}`], CLI_FOR: saida ? 'C' : 'F', CODIGO_CLI_FOR: pessoa.codigo, ESTADO_CLI_FOR: pessoa.uf, CIDADE_CLI_FOR: pessoa.cidade, OBSERVACOES: 'Demo SPED PIS/COFINS', ...extra } });
    if (n) await gravarImposto(n.codigo, itens);
    return n;
  };
  const [aco, tinta, tela] = produtos;
  let feitas = 0;
  for (const [k, mes] of meses.entries()) {
    const d = (x) => `${mes}-${String(x).padStart(2, '0')}`;
    const [v, c] = [31001 + k * 100, 61001 + k * 100];
    const peso = 1 + k * 0.2;
    const lista = [
      [MATRIZ, true, v, d(4), pessoas.cliente, [item(aco, 340 * peso, 210, 12, '5.101', BASICA), item(tela, 40, 95, 12, '5.101', BASICA)]],
      [MATRIZ, true, v + 1, d(11), pessoas.cliente, [item(tinta, 60, 130, 12, '5.102', ZERO)]],
      [MATRIZ, true, v + 2, d(19), pessoas.exterior, [item(aco, 50 * peso, 240, 0, '7.101', EXPORTACAO, '041')]],
      [FILIAL, true, v + 3, d(21), pessoas.cliente, [item(tela, 90 * peso, 98, 12, '5.102', BASICA)]],
      [MATRIZ, false, c, d(3), pessoas.fornecedor, [item(aco, 200, 105, 12, '1.101', CREDITO), item(tela, 80, 52, 12, '1.102', CREDITO)]],
      [MATRIZ, false, c + 1, d(9), pessoas.fornecedor, [item(tinta, 10, 85, 12, '1.556', SEM_CREDITO)]],
      [FILIAL, false, c + 2, d(14), pessoas.fornecedor, [item(tela, 60, 50, 12, '1.102', CREDITO)]],
      [MATRIZ, false, c + 3, d(16), pessoas.energia, [item(tinta, 1, 3480, 0, '1.253', CREDITO, '041')], {}, '66'],
    ];
    for (const l of lista) if (await gravar(...l)) feitas++;
    // serviço tomado: a nota só tem o item de serviço
    const servico = item(0, 1, 2600 * peso, 0, '1.933', CREDITO);
    const s = await gravar(MATRIZ, false, c + 4, d(18), pessoas.fornecedor, [servico], { CHAVE_NFE: '', TOTAL_PRODUTOS: 0, TOTAL_SERVICOS: servico.total }, '99');
    if (s) {
      await u.sql(`DELETE FROM ${P('mvto_produtos')} WHERE CHAVE_MVTO = ?`, [s.codigo]);
      await u.sql(`UPDATE ${P('mvto_tributos')} SET PROD_SERV = 'S' WHERE CHAVE_MVTO = ?`, [s.codigo]);
      await copiar('principal', 'mvto_servicos', 'CODIGO > 0', { CHAVE_MVTO: s.codigo, ITEM: 1, SERVICO: 10, QUANTIDADE: 1, VALOR_UNITARIO: servico.total, VALOR_DESCONTO: 0, TOTAL: servico.total, CFOP: '1.933', DATA_MVTO: d(18), CANCELADA: 'N', NATUREZA_BASE_CREDITO_SPED: '13' }, 'CODIGO');
      await gravarImposto(s.codigo, [servico], 'mvto_servicos', 'S');
      feitas++;
    }
    // frete sem PIS/COFINS na nota: fica para o usuário marcar na conferência
    const f = await gravar(MATRIZ, false, c + 5, d(20), pessoas.fornecedor, [item(aco, 1, 780, 12, '1.352', SEM_CREDITO)], {}, '57');
    if (f) {
      for (const t of ['mvto_produtos', 'mvto_tributos']) await u.sql(`DELETE FROM ${P(t)} WHERE CHAVE_MVTO = ?`, [f.codigo]);
      const base = `${f.chave.slice(0, 20)}57${f.chave.slice(22, 43)}`;
      await u.sql(`UPDATE ${P('cad_nf')} SET CHAVE_NFE = ? WHERE CODIGO = ?`, [base + digitoChave(base), f.codigo]);
      feitas++;
    }
  }
  for (const mes of meses) await u.api('POST', '/contabil_espelho_fiscal/sincronizar', { filiais: [MATRIZ, FILIAL], mes }, tolerar);
  return feitas;
}

async function informados(meses) {
  const [receita, compras, energia] = [await conta('7.1.01', 'Receita de vendas'), await conta('7.2.01', 'Custo das compras'), await conta('7.2.02', 'Energia elétrica')];
  await u.api('PUT', `${URL}/contas`, { filial: MATRIZ, contas: [{ tipo: 'RECEITA', cfop: '', conta: receita }, { tipo: 'CREDITO', cfop: '', conta: compras }, { tipo: 'CREDITO', cfop: '1253', conta: energia }] });
  await u.api('PUT', `${URL}/naturezas`, { filial: MATRIZ, naturezas: [{ cst: '06', ncm: '', natureza: '911', descricao: 'Receitas financeiras e outras com alíquota zero' }, { cst: '08', ncm: '', natureza: '999', descricao: 'Exportação' }] });
  const { total } = (await u.api('GET', `${URL}/lancamentos?somente_total=1&filial=${MATRIZ}`)) || {};
  if (total) return;
  const tresAtras = mesAtras(3);
  await u.api('PUT', `${URL}/saldo`, { filial: MATRIZ, mes: tresAtras, linhas: [['PIS', 640, 210], ['COFINS', 2948, 967.3]].map(([tributo, apurado, descontado]) => ({ origem: tresAtras, tributo, codigo: '101', apurado, descontado })) }, tolerar);
  const imposto = { cst: '50', aliquota_pis: 1.65, aliquota_cofins: 7.6 };
  const [fornecedor] = await u.sql(`SELECT CODIGO c FROM ${C('cad_forn')} WHERE RAZAO_SOCIAL = 'Aços Exemplo do Paraná Ltda'`);
  const [primeiro, segundo] = meses;
  const lancar = (corpo) => u.api('POST', `${URL}/lancamentos`, { filial: MATRIZ, ...corpo });
  const pago = await lancar({ tipo: 'OUTRA_OPERACAO', competencia: primeiro, competencia_fim: mesAtras(-9), descricao: 'Aluguel do galpão', valor: 6400, natureza_credito: '05', participante_tipo: 'FORNECEDOR', participante: fornecedor.c, ...imposto });
  await lancar({ tipo: 'DEPRECIACAO', competencia: primeiro, competencia_fim: mesAtras(-33), descricao: 'Depreciação da dobradeira', valor: 1850, bem: 'MAQUINA', utilizacao: 'PRODUCAO', ...imposto });
  await lancar({ tipo: 'AQUISICAO_IMOBILIZADO', competencia: segundo, descricao: 'Torno CNC', documento: 'NF 4410', valor: 18000, bem: 'MAQUINA', utilizacao: 'PRODUCAO', parcelas: 1, mes_aquisicao: segundo, ...imposto });
  await lancar({ tipo: 'RETENCAO', competencia: segundo, data_operacao: `${segundo}-22`, descricao: 'Retenção da montadora', cnpj: '11222333000181', natureza_retencao: 'EMPRESA_PRIVADA', valor: 8800, valor_pis: 57.2, valor_cofins: 264 });
  await lancar({ tipo: 'AJUSTE_CREDITO', competencia: segundo, data_operacao: `${segundo}-28`, descricao: 'Estorno do crédito de material perdido', sinal: 'REDUCAO', codigo_ajuste: '06', codigo_apuracao: '101', aliquota_pis: 1.65, aliquota_cofins: 7.6, valor_pis: 12.4, valor_cofins: 57.12 });
  if (pago && pago.id) await u.api('PUT', `${URL}/lancamentos/${pago.id}`, { filial: MATRIZ, competencia: primeiro, competencia_fim: mesAtras(-9), descricao: 'Aluguel do galpão da fábrica', valor: 6800, natureza_credito: '05', participante_tipo: 'FORNECEDOR', participante: fornecedor.c, ...imposto });
}

async function esperar(id) {
  for (let i = 0; i < 60; i++) {
    const g = await u.api('GET', `${URL}/${id}`);
    if (g && g.situacao !== 'PROCESSANDO') return g;
    await new Promise((ok) => setTimeout(ok, 500));
  }
  return null;
}

async function pessoas() {
  const fornecedor = async (nome, x) => {
    const ler = async () => (await u.sql(`SELECT CODIGO FROM ${C('cad_forn')} WHERE RAZAO_SOCIAL = ?`, [nome]))[0];
    if (!(await ler())) await copiar('publico', 'cad_forn', 'CODIGO > 0', { RAZAO_SOCIAL: nome, NOME_FANTASIA: nome.replace(/ Ltda$/, ''), REGIME_TRIBUT: 'N', email: 'fornecedor@example.com', CHAVE_PIX: null, CLIENTE_COPIA_ID: 0, OBSERVACOES: '', CEP: '87010-000', TELEFONE: '', CELULAR: '', CIDADE: 'Maringá', ESTADO: 'PR', COD_CIDADE_IBGE: 4115200, INSCRICAO: '', ...x }, 'CODIGO');
    return { codigo: (await ler()).CODIGO, cnpj: x.CNPJ.replace(/\D/g, ''), uf: 'PR', cidade: 'Maringá' };
  };
  const cliente = async (nome, x) => {
    const ler = async () => (await u.sql(`SELECT CODIGO FROM ${C('cad_clie')} WHERE NOME = ?`, [nome]))[0];
    if (!(await ler())) await copiar('publico', 'cad_clie', 'CODIGO = 1', { NOME: nome, FIS_JUR: 'J', EMAIL: 'cliente@example.com', ...x }, 'CODIGO');
    return { codigo: (await ler()).CODIGO, uf: x.ESTADO, cidade: x.CIDADE };
  };
  const doc = (raiz) => comMascara(digitos(`${raiz}000100`));
  return {
    fornecedor: await fornecedor('Aços Exemplo do Paraná Ltda', { CNPJ: doc('44555666'), ENDERECO: 'Rua da Siderurgia', NUMERO: '910', BAIRRO: 'Zona Industrial' }),
    energia: await fornecedor('Energia Exemplo Ltda', { CNPJ: doc('55666777'), ENDERECO: 'Avenida da Luz', NUMERO: '12', BAIRRO: 'Centro' }),
    cliente: await cliente('Estruturas Exemplo Norte Ltda', { CPF: doc('66777888'), ENDERECO: 'Rua das Pontes', NUMERO: '44', BAIRRO: 'Centro', CIDADE: 'Maringá', ESTADO: 'PR', COD_CIDADE_IBGE: 4115200 }),
    exterior: await cliente('Sample Steel Buyers Inc', { CPF: '', ENDERECO: 'Main Street', NUMERO: '100', BAIRRO: 'Downtown', CIDADE: 'Miami', ESTADO: 'EX', COD_CIDADE_IBGE: 9999999, PAIS: '2496' }),
  };
}

async function gerar(ctx) {
  for (const t of ['sped_contrib_leiaute', 'sped_contrib_lancamento', 'sped_contrib_geracao']) {
    if (!(await u.existeTabela('principal', t))) return void ctx.avisos.push(`SPED PIS/COFINS: falta a tabela ${t} (rode os scripts_banco/script_sped_contrib_*.sql).`);
  }
  const [compra] = await u.sql(`SELECT CODIGO, SERIE FROM ${P('cad_nf')} WHERE CODIGO = 99064`);
  const [venda] = await u.sql(`SELECT N.CODIGO FROM ${P('cad_nf')} N JOIN ${P('mvto_produtos')} M ON M.CHAVE_MVTO = N.CODIGO AND M.ITEM = 1 AND M.TIPO = 'F' WHERE N.FILIAL = 1 AND N.TRANSACAO = 3 AND N.SITUACAO_NFE = 'A' ORDER BY N.CODIGO LIMIT 1`);
  if (!compra || !venda) return void ctx.avisos.push('SPED PIS/COFINS: faltam a compra 99064 e a venda modelo das notas.');
  await empresas(compra);
  const meses = [mesAtras(2), mesAtras(1)];
  ctx.contagem['Notas do SPED PIS/COFINS'] = await notas(meses, { compra: compra.CODIGO, venda: venda.CODIGO }, [1, 2, 3], await pessoas());
  await informados(meses);
  const { total } = (await u.api('GET', `${URL}?filial=${MATRIZ}&situacao=CONCLUIDA,TRANSMITIDA&somente_total=1`)) || {};
  if (total) return;
  const [ano, mes] = meses[0].split('-').map(Number);
  const r = await u.api('POST', `${URL}/gerar`, { filial: MATRIZ, ano, mes, finalidade: 'ORIGINAL', opcoes: {} }, tolerar);
  const g = r && r.id ? await esperar(r.id) : null;
  if (!g || g.situacao !== 'CONCLUIDA') return void ctx.avisos.push(`SPED PIS/COFINS de ${meses[0]} não gerado: ${JSON.stringify(g && g.erro).slice(0, 800)}`);
  await u.api('PUT', `${URL}/${r.id}/transmitida`, { data: u.dia(0), recibo: 'DE.M0.00.00.00.00.00.00.00.00.00.00.00.00.00.00.00.00.20.26-1' }, tolerar);
}

module.exports = { gerar, pessoas, gravarImposto, digitos, comMascara };

if (require.main === module) {
  (async () => { await u.prepararApi(); const ctx = { contagem: {}, avisos: [] }; await gerar(ctx); console.log(ctx); await u.fechar(); })().catch((e) => { console.error(e); process.exit(1); });
}
