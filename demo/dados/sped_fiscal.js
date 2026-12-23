// Contábil e Escrita > SPED > Gerar SPED Fiscal, Créditos de ICMS, ICMS ST e IPI e Indicadores de benefício: o mês
// passado da empresa 1 (o mesmo do espelho fiscal) pronto para gerar, com tudo fictício:
//   - cadastro: código IBGE das empresas 1 e 2, séries com o modelo fiscal (MOD_SINTEGRA) igual ao modelo da nota,
//     contador da empresa 1 com CPF gerado, endereço e município, códigos de receita das obrigações (1015, 1023,
//     1031, 1040: códigos fictícios) e dias de vencimento nos parâmetros da empresa;
//   - notas do mês com chave de acesso ficam autorizadas (SITUACAO_NFE A; C nas canceladas) e as sem CFOP no
//     cabeçalho recebem o CFOP do primeiro item, no faturamento e no espelho (para não criar diferença no espelho);
//   - regras de crédito pela API (compra para revenda credita só o ICMS, devolução credita ICMS e ST, uso e
//     consumo sem crédito; uma alterada, com histórico) e indicadores de benefício pela API (um alterado);
//   - uma nota de exportação (cliente dos Estados Unidos, para a DU-E do 1100) e uma conta de energia modelo 06 com a classe
//     de consumo e o tipo de ligação nos parâmetros da empresa;
//   - empresa 21, de Santa Catarina, com o TTD 478: vendas pela internet de 4%, 7% e 12%, uma com item fora da regra e uma
//     devolução referenciada (C195/C197 e apuração em separado);
//   - empresa 22, do Rio Grande do Sul, com a importação e a antecipação lançadas pela API: compras de 4% de Santa Catarina (uma do
//     mês anterior, para o crédito, e uma de 12%, dispensada) e três importações, uma de cada forma de pagamento; uma compra e uma
//     importação ficam sem lançar, para a busca de notas e o aviso da geração;
//   - gerações pela API: a original do mês, marcada como transmitida, e um substituto concluído.
// Reexecutável: o que já existe não é gravado de novo (as regras e os indicadores repetidos voltam 409 e são
// ignorados; com o mês já transmitido e o substituto concluído, não gera outra vez).
const u = require('./util');
const { nota, copiar } = require('./ressarcimento_st');

const SC = 21; // empresa fictícia de Santa Catarina
const RS = 22; // empresa fictícia do Rio Grande do Sul

function mesPassado() {
  const [ano, mes] = u.dia(0).split('-').map(Number);
  return mes === 1 ? { ano: ano - 1, mes: 12 } : { ano, mes: mes - 1 };
}

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Espera a geração sair de "Processando" (até 2 minutos); devolve a geração. */
async function aguardar(id) {
  for (let i = 0; i < 120; i++) {
    const g = await u.api('GET', `/contabil_sped_fiscal/${id}`, undefined, { tolerar: true });
    const sit = g && (g.situacao || (g.geracao && g.geracao.situacao));
    if (sit && sit !== 'P') return { ...g, situacao: sit };
    await esperar(1000);
  }
  return null;
}

async function cadastros(ctx, ano, mes) {
  const T = u.T;
  const P = (t) => T('principal', t);
  // Código IBGE das empresas sem ele (1 Maringá, 2 Londrina) e contador da empresa 1 com documento e município
  await u.sql(`UPDATE ${P('empresas')} SET COD_CIDADE_IBGE = 4115200 WHERE FILIAL = 1 AND IFNULL(COD_CIDADE_IBGE, 0) = 0`);
  await u.sql(`UPDATE ${P('empresas')} SET COD_CIDADE_IBGE = 4113700 WHERE FILIAL = 2 AND IFNULL(COD_CIDADE_IBGE, 0) = 0`);
  const [contador] = await u.sql(`SELECT CPF_CON FROM ${P('empresas')} WHERE FILIAL = 1`);
  if (contador && !String(contador.CPF_CON || '').replace(/\D/g, '')) {
    await u.sql(`UPDATE ${P('empresas')} SET NOME_CON = IFNULL(NULLIF(TRIM(NOME_CON), ''), 'Escritório Contábil Exemplo'), CPF_CON = ?,
      CRC_CON = IFNULL(NULLIF(TRIM(CRC_CON), ''), 'PR-012345/O-1'), END_CON = 'Rua das Contas', NUM_CON = '100', BAI_CON = 'Centro',
      CEP_CON = '87010-000', TEL_CON = '(44) 3000-1000', EMA_CON = 'contato@contabilexemplo.com.br', COD_CIDCON_IBGE = 4115200
      WHERE FILIAL = 1`, [u.cpf()]);
  }
  // Códigos de receita fictícios das obrigações (E116, E250, E316 DIFAL e FCP) e dias de vencimento
  await u.sql(`UPDATE ${P('empresas')} SET SPED_E116 = IFNULL(NULLIF(TRIM(SPED_E116), ''), '1015'), SPED_E250 = IFNULL(NULLIF(TRIM(SPED_E250), ''), '1023'),
    SPED_E316_DIFAL = IFNULL(NULLIF(TRIM(SPED_E316_DIFAL), ''), '1031'), SPED_E316_FCP = IFNULL(NULLIF(TRIM(SPED_E316_FCP), ''), '1040')
    WHERE FILIAL = 1`);
  if (await u.existeTabela('principal', 'empresa_parametros')) {
    const [col] = await u.sql(`SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'empresa_parametros'
      AND COLUMN_NAME = 'sped_dia_venc_icms'`, [`${u.PREFIXO}_principal`]);
    if (Number(col.n)) {
      const [p] = await u.sql(`SELECT id FROM ${P('empresa_parametros')} WHERE empresa_id = 1 LIMIT 1`);
      if (!p) await u.sql(`INSERT INTO ${P('empresa_parametros')} (empresa_id) VALUES (1)`);
      await u.sql(`UPDATE ${P('empresa_parametros')} SET sped_dia_venc_icms = IF(sped_dia_venc_icms = 0, 12, sped_dia_venc_icms),
        sped_dia_venc_st = IF(sped_dia_venc_st = 0, 9, sped_dia_venc_st), sped_dia_venc_difal = IF(sped_dia_venc_difal = 0, 15, sped_dia_venc_difal)
        WHERE empresa_id = 1`);
    } else ctx.avisos.push('SPED Fiscal: empresa_parametros sem as colunas do SPED (rode scripts_banco/script_sped_obrigacoes.sql).');
  }
  // Séries com o modelo fiscal igual ao da nota (NF-e 55, NFC-e 65)
  await u.sql(`UPDATE ${P('series')} SET MOD_SINTEGRA = MODELO WHERE MODELO IN ('55', '65') AND IFNULL(MOD_SINTEGRA, '') <> MODELO`);

  // Notas do mês da empresa 1: autorizadas quando têm chave; CFOP do cabeçalho pelo primeiro item
  const periodo = `${ano}-${String(mes).padStart(2, '0')}`;
  for (const tabela of ['cad_nf', 'cad_nf_espelho']) {
    await u.sql(`UPDATE ${P(tabela)} SET SITUACAO_NFE = IF(CANCELADA = 'S', 'C', 'A')
      WHERE FILIAL = 1 AND DATE_FORMAT(DATA_SAIDA_ENTRADA, '%Y-%m') = ? AND LENGTH(TRIM(IFNULL(CHAVE_NFE, ''))) = 44 AND IFNULL(SITUACAO_NFE, '') IN ('', 'N')`,
    [periodo]);
  }
  const semCfop = await u.sql(`SELECT E.CODIGO, (SELECT TRIM(P.CFOP) FROM ${P('mvto_produtos_espelho')} P WHERE P.CHAVE_MVTO = E.CODIGO
      AND TRIM(IFNULL(P.CFOP, '')) <> '' ORDER BY P.ITEM LIMIT 1) CFOP
    FROM ${P('cad_nf_espelho')} E WHERE E.FILIAL = 1 AND DATE_FORMAT(E.DATA_SAIDA_ENTRADA, '%Y-%m') = ? AND TRIM(IFNULL(E.CFOP, '')) = ''`, [periodo]);
  for (const n of semCfop.filter((x) => x.CFOP)) {
    await u.sql(`UPDATE ${P('cad_nf_espelho')} SET CFOP = ? WHERE CODIGO = ? AND TRIM(IFNULL(CFOP, '')) = ''`, [n.CFOP, n.CODIGO]);
  }
  // O faturamento recebe o mesmo CFOP do espelho (sem ele, a nota apareceria em Diferenças no espelho fiscal)
  await u.sql(`UPDATE ${P('cad_nf')} N JOIN ${P('cad_nf_espelho')} E ON E.CODIGO = N.CODIGO SET N.CFOP = E.CFOP
    WHERE E.FILIAL = 1 AND DATE_FORMAT(E.DATA_SAIDA_ENTRADA, '%Y-%m') = ? AND TRIM(IFNULL(N.CFOP, '')) = '' AND TRIM(IFNULL(E.CFOP, '')) <> ''`, [periodo]);
}

async function creditos(ctx) {
  const regras = [
    // Compra para revenda: credita o ICMS; ST e IPI sem crédito (vão para outras despesas)
    { filial: 1, transacao: 2, serie: 1, cfop: '1.102', creditar_icms: 'S', creditar_icmsst: 'N', creditar_ipi: 'N', icmsst_outras_despesas: 'S', ipi_outras_despesas: 'S' },
    { filial: 1, transacao: 2, serie: 1, cfop: '2.102', creditar_icms: 'S', creditar_icmsst: 'N', creditar_ipi: 'N', icmsst_outras_despesas: 'S', ipi_outras_despesas: 'S' },
    // Devolução de venda: credita ICMS e ST, sem IPI
    { filial: 1, transacao: 8, serie: 1, cfop: '1.202', creditar_icms: 'S', creditar_icmsst: 'S', creditar_ipi: 'N' },
    // Uso e consumo: nenhum crédito (CFOP fora da lista da transação: grava com aviso)
    { filial: 1, transacao: 9, serie: 1, cfop: '1.556', creditar_icms: 'N', creditar_icmsst: 'N', creditar_ipi: 'N', icmsst_outras_despesas: 'S', ipi_outras_despesas: 'S' },
    // Compra para revenda com impostos, de fora do estado
    { filial: 1, transacao: 50, serie: 1, cfop: '2.102', creditar_icms: 'S', creditar_icmsst: 'N', creditar_ipi: 'N' },
  ];
  let novas = 0;
  for (const r of regras) {
    const resp = await u.api('POST', '/contabil_sped_creditos', r, { tolerar: true });
    if (resp) novas++;
  }
  // Uma alteração (para o histórico): a devolução passa a creditar também o IPI
  const lista = await u.api('GET', '/contabil_sped_creditos?filial=1&texto=1.202', undefined, { tolerar: true });
  const devolucao = lista && (lista.data || []).find((x) => x.transacao === 8 && x.cfop === '1.202');
  if (devolucao && devolucao.creditar_ipi === 'N') {
    await u.api('PUT', `/contabil_sped_creditos/${devolucao.codigo}`, { ...regras[2], creditar_icmsst: 'N', creditar_ipi: 'S' }, { tolerar: true });
  }
  // Os 409 de regras já cadastradas (segunda execução) não são falha
  for (let i = u.falhas.length - 1; i >= 0; i--) if (/contabil_sped_creditos -> 409/.test(u.falhas[i])) u.falhas.splice(i, 1);
  const total = await u.api('GET', '/contabil_sped_creditos?somente_total=1', undefined, { tolerar: true });
  ctx.contagem['Regras de crédito do SPED Fiscal'] = (total && total.total) || 0;
  return novas;
}

async function beneficios(ctx) {
  if (!(await u.existeTabela('principal', 'sped_ajuste_beneficio'))) {
    ctx.avisos.push('SPED Fiscal: sem a tabela sped_ajuste_beneficio (rode scripts_banco/script_sped_ajuste_beneficio.sql).');
    return;
  }
  const itens = [
    { cod_aj: 'PR020001', indicador: '0', descricao: 'Exemplo: estorno de débito sem benefício' },
    { cod_aj: 'PR020211', indicador: '1', descricao: 'Exemplo: crédito presumido' },
    { cod_aj: 'PR050001', indicador: '9', descricao: 'Exemplo: ajuste de benefício não previsto nas alíneas' },
    { cod_aj: 'PR10000001', indicador: '0', descricao: 'Exemplo: ajuste de documento fiscal' },
  ];
  for (const b of itens) await u.api('POST', '/contabil_sped_beneficio', b, { tolerar: true });
  // Uma alteração (para o histórico): o crédito presumido passa para a alínea b
  const atual = await u.api('GET', '/contabil_sped_beneficio/PR020211', undefined, { tolerar: true });
  if (atual && atual.indicador === '1') await u.api('PUT', '/contabil_sped_beneficio/PR020211', { indicador: '2' }, { tolerar: true });
  for (let i = u.falhas.length - 1; i >= 0; i--) if (/contabil_sped_beneficio -> 409/.test(u.falhas[i])) u.falhas.splice(i, 1);
  const total = await u.api('GET', '/contabil_sped_beneficio?somente_total=1', undefined, { tolerar: true });
  ctx.contagem['Indicadores de benefício do SPED Fiscal'] = (total && total.total) || 0;
}

/** Nota de exportação e conta de energia do mês, fictícias, sincronizadas no espelho. */
async function exportacaoEnergia(ctx, ano, mes) {
  const P = (t) => u.T('principal', t);
  const C = (t) => u.T('publico', t);
  const dia = (d) => `${ano}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const [modelo] = await u.sql(`SELECT N.CODIGO FROM ${P('cad_nf')} N JOIN ${P('mvto_produtos')} M ON M.CHAVE_MVTO = N.CODIGO AND M.ITEM = 1 AND M.TIPO = 'F'
    WHERE N.FILIAL = 1 AND N.TRANSACAO = 3 AND N.SITUACAO_NFE = 'A' ORDER BY N.CODIGO LIMIT 1`);
  if (!modelo) { ctx.avisos.push('SPED Fiscal: falta a venda para fora do estado, modelo da nota de exportação.'); return; }
  const NOME = 'Harbor Tools Example Inc.';
  let [cliente] = await u.sql(`SELECT CODIGO FROM ${C('cad_clie')} WHERE NOME = ?`, [NOME]);
  if (!cliente) {
    await copiar('publico', 'cad_clie', 'CODIGO = 2', { NOME, APELIDO: 'Harbor Tools', CPF: '', RG: '', ENDERECO: 'Example Avenue', NUMERO: '100', BAIRRO: 'Downtown', CEP: '00000-000', CIDADE: 'Exterior', ESTADO: 'EX',
      COD_CIDADE_IBGE: 9999999, PAIS: '2496', TELEFONE_COM: '', EMAIL: 'contact@example.com', EMAIL_FISCAL: '', CONTRIB: 'N', ESTRANGEIRO: 'S', HELENA_ID: null,
      ENDERECO_E: '', NUMERO_E: '', COMPLEMENTO_E: '', BAIRRO_E: '', CIDADE_E: '', ESTADO_E: '', CEP_E: '00000-000' }, 'CODIGO');
    [cliente] = await u.sql(`SELECT CODIGO FROM ${C('cad_clie')} WHERE NOME = ?`, [NOME]);
  }
  const [empresa] = await u.sql(`SELECT CNPJ FROM ${P('empresas')} WHERE FILIAL = 1`);
  const cnpj = String(empresa.CNPJ).replace(/\D/g, '').padStart(14, '0').slice(-14);
  const produtos = await u.sql(`SELECT CODIGO FROM ${C('cad_prod')} WHERE CODIGO IN (1, 2) ORDER BY CODIGO`);
  await nota({ modelo: modelo.CODIGO, transacao: 3, numero: 64001, data: dia(5), cnpj, cabecalho: { CODIGO_CLI_FOR: cliente.CODIGO, ESTADO_CLI_FOR: 'EX', OBSERVACOES: 'Demo exportação' },
    itens: produtos.map((p, i) => ({ produto: p.CODIGO, quantidade: 40 - i * 15, preco: 180, total: (40 - i * 15) * 180, cst: '041', cfop: '7.102', base: 0, icms: 0, baseSt: 0, st: 0 })) });

  // Conta de energia: série própria, modelo 06, só o cabeçalho (o valor vai como serviço, igual ao lançamento do desktop)
  let [serie] = await u.sql(`SELECT CODIGO FROM ${P('series')} WHERE FILIAL = 1 AND MODELO = '06'`);
  if (!serie) {
    await copiar('principal', 'series', 'FILIAL = 1 AND CODIGO = 33', { NOME: 'EG', SERIE: 'U', MODELO: '06', MOD_SINTEGRA: '06' }, 'CODIGO');
    [serie] = await u.sql(`SELECT CODIGO FROM ${P('series')} WHERE FILIAL = 1 AND MODELO = '06'`);
  }
  const [ja] = await u.sql(`SELECT CODIGO FROM ${P('cad_nf')} WHERE FILIAL = 1 AND SERIE = ? AND NUMERO_NF = 7001`, [serie.CODIGO]);
  if (!ja) {
    const [{ prox }] = await u.sql(`SELECT MAX(CODIGO) + 1 prox FROM ${P('cad_nf')}`);
    await copiar('principal', 'cad_nf', `CODIGO = ${modelo.CODIGO}`, { CODIGO: prox, NUMERO_NF: 7001, SERIE: serie.CODIGO, CHAVE_NFE: '', TRANSACAO: 9, CLI_FOR: 'F', CODIGO_CLI_FOR: 22, ESTADO_CLI_FOR: 'PR', CFOP: '1.253', TRAT_TRIBUT: '90',
      SITUACAO_NFE: 'N', CANCELADA: 'N', DATA_EMISSAO: dia(10), DATA_SAIDA_ENTRADA: dia(12), DATA_CADASTRO: `${dia(12)} 08:00:00`, BASE_ICMS: 0, VALOR_ICMS: 0, BASE_ICMS_SUB: 0, VALOR_ICMS_SUB: 0,
      TOTAL_PRODUTOS: 0, TOTAL_SERVICOS: 1864.37, TOTAL_NF: 1864.37, VALOR_FRETE: 0, DESC_PROD: 0, OBSERVACOES: 'Demo conta de energia' });
  }
  const [col] = await u.sql(`SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_energia_classe'`, [`${u.PREFIXO}_principal`]);
  if (Number(col.n)) await u.sql(`UPDATE ${P('empresa_parametros')} SET sped_energia_classe = 'COMERCIAL', sped_energia_ligacao = 'TRIFASICO' WHERE empresa_id = 1`);
  else ctx.avisos.push('SPED Fiscal: empresa_parametros sem a classe da energia (rode scripts_banco/script_sped_energia.sql).');
  await u.api('POST', '/contabil_espelho_fiscal/sincronizar', { filiais: [1], mes: `${ano}-${String(mes).padStart(2, '0')}` }, { tolerar: true });
}

/** Empresa fictícia de Santa Catarina com o TTD 478 e as notas do mês. */
async function rioGrandeDoSul(ctx, ano, mes) {
  const P = (t) => u.T('principal', t);
  const C = (t) => u.T('publico', t);
  if (!(await u.existeTabela('principal', 'sped_icms_rs'))) { ctx.avisos.push('SPED Fiscal: sem a tabela sped_icms_rs (rode scripts_banco/script_sped_icms_rs.sql).'); return; }
  const doMes = (a, m) => (d) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dia = doMes(ano, mes);
  const anterior = mes === 1 ? doMes(ano - 1, 12) : doMes(ano, mes - 1);
  const [compra] = await u.sql(`SELECT CODIGO, SERIE FROM ${P('cad_nf')} WHERE CODIGO = 99064`);
  if (!compra) { ctx.avisos.push('SPED Fiscal: falta a compra 99064, modelo das notas do Rio Grande do Sul.'); return; }
  const [empresa] = await u.sql(`SELECT FILIAL FROM ${P('empresas')} WHERE FILIAL = ?`, [RS]);
  if (!empresa) {
    await copiar('principal', 'empresas', 'FILIAL = 1', { FILIAL: RS, RAZAO_SOCIAL: 'Exemplo Importadora Gaúcha Ltda', NOME_FANTASIA: 'Exemplo Rio Grande do Sul', NOME_REDUZ: 'Ex. RS', CNPJ: '11.222.333/0022-06', INSCRICAO: '0963000012',
      ENDERECO: 'Rua dos Andradas', NUMERO: '300', BAIRRO: 'Centro Histórico', CEP: '90020-000', CIDADE: 'Porto Alegre', ESTADO: 'RS', COD_CIDADE_IBGE: 4314902, SPED_E116: '1015', SPED_REG1926: '1015' });
    await u.inserir('principal', 'usuario_filial', [{ LIG_ID_USUARIO: 1, LIG_ID_FILIAL: RS, PRIORIDADE: 22 }]);
    await copiar('principal', 'transacoes', 'FILIAL = 1 AND CODIGO = 2', { FILIAL: RS }, 'ID');
    await copiar('principal', 'series', "FILIAL = 1 AND SERIE = '1' AND MODELO = '55' AND ORIGEM = 'P'", { FILIAL: RS }, 'CODIGO');
    await copiar('principal', 'series', `FILIAL = 1 AND CODIGO = ${compra.SERIE}`, { FILIAL: RS, MODELO: '55', MOD_SINTEGRA: '55', ORIGEM: 'T', GERAR: 'S' }, 'CODIGO');
    await u.sql(`INSERT INTO ${P('empresa_parametros')} (empresa_id, sped_dia_venc_icms) VALUES (?, 12)`, [RS]);
  }
  const serie = async (origem) => (await u.sql(`SELECT CODIGO FROM ${P('series')} WHERE FILIAL = ? AND ORIGEM = ? ORDER BY CODIGO LIMIT 1`, [RS, origem]))[0].CODIGO;
  const series = { P: await serie('P'), T: await serie('T') };
  const fornecedor = async (nome, x) => {
    const ler = () => u.sql(`SELECT CODIGO FROM ${C('cad_forn')} WHERE RAZAO_SOCIAL = ?`, [nome]);
    if (!(await ler()).length) await copiar('publico', 'cad_forn', 'CODIGO > 0', { RAZAO_SOCIAL: nome, NOME_FANTASIA: nome.replace(/ (Ltda|Co)$/, ''), REGIME_TRIBUT: 'N', email: 'fornecedor@example.com', CHAVE_PIX: null, CLIENTE_COPIA_ID: 0, OBSERVACOES: '', ENDERECO: 'Rua do Porto', NUMERO: '500', BAIRRO: 'Centro', CEP: '', TELEFONE: '', CELULAR: '', ...x }, 'CODIGO');
    return (await ler())[0].CODIGO;
  };
  const catarinense = await fornecedor('Importados Exemplo do Vale Ltda', { CNPJ: '22.333.444/0001-81', INSCRICAO: '250000020', CIDADE: 'Itajaí', ESTADO: 'SC', COD_CIDADE_IBGE: 4208203 });
  const estrangeiro = await fornecedor('Sample Tools Trading Co', { CNPJ: '', INSCRICAO: '', CIDADE: 'Shenzhen', ESTADO: 'EX', COD_CIDADE_IBGE: 9999999, PAIS: '1600' });
  const item = (produto, quantidade, preco, aliquota, cfop, cst) => {
    const total = quantidade * preco;
    return { produto, quantidade, preco, total, cst, cfop, base: total, icms: Math.round(total * aliquota) / 100, baseSt: 0, st: 0 };
  };
  const lancar = (numero, data, importada, itens) => nota({ modelo: compra.CODIGO, transacao: 2, numero, data, cnpj: importada ? '11222333002206' : '22333444000181', filial: RS, uf: importada ? '43' : '42', itens,
    cabecalho: { SERIE: series[importada ? 'P' : 'T'], CLI_FOR: 'F', CODIGO_CLI_FOR: importada ? estrangeiro : catarinense, ESTADO_CLI_FOR: importada ? 'EX' : 'SC', CIDADE_CLI_FOR: importada ? 'Shenzhen' : 'Itajaí', OBSERVACOES: 'Demo ICMS do RS' } });
  const compras = [[77001, anterior(18), [item(1, 100, 50, 4, '2.102', '200')]], [77002, dia(6), [item(1, 200, 50, 4, '2.102', '200'), item(2, 50, 80, 12, '2.102', '000')]], [77003, dia(12), [item(2, 40, 80, 12, '2.102', '000')]], [77004, dia(21), [item(2, 30, 90, 4, '2.102', '200')]]];
  const importacoes = [[78001, dia(5), dia(4)], [78002, dia(11), dia(10)], [78003, dia(17), anterior(28)], [78004, dia(24), dia(23)]];
  const codigos = {};
  for (const [numero, data, itens] of compras) codigos[numero] = ((await lancar(numero, data, false, itens)) || {}).codigo;
  for (const [k, [numero, data, desembaraco]] of importacoes.entries()) {
    const n = await lancar(numero, data, true, [item(1, 100 + 50 * k, 100, 17, '3.102', '100'), ...(k ? [] : [item(2, 10, 200, 17, '3.102', '100')])]);
    if (!n) continue;
    codigos[numero] = n.codigo;
    await u.inserir('principal', 'di_fatur', [{ FATUR: n.codigo, PROD: 1, ITEM: 1, DOCUMENTO: `26/000${numero}`, DATA_REGISTRO: desembaraco, DATA_DESEMBAR: desembaraco, LOCAL_DESEMBAR: 'Porto de Rio Grande', UF_DESEMBAR: 'RS', VIA_TRANSPORTE: 'MA' }]);
  }
  for (const d of [dia, anterior]) await u.api('POST', '/contabil_espelho_fiscal/sincronizar', { filiais: [RS], mes: d(1).slice(0, 7) }, { tolerar: true });
  const incluir = async (numeros, corpo) => {
    const notas = numeros.map((x) => codigos[x]).filter(Boolean).map((x) => ({ nota: x }));
    return notas.length ? ((await u.api('POST', '/contabil_icms_rs', { ...corpo, notas }, { tolerar: true })) || {}).codigos || [] : [];
  };
  await incluir([77001, 77002], { tipo: 'ANTECIPACAO' });
  const [paga] = await incluir([78001], { tipo: 'IMPORTACAO', forma_pagamento: 'PAGAMENTO_FATO_GERADOR' });
  if (paga) await u.api('PUT', `/contabil_icms_rs/${paga}`, { data_desembaraco: dia(4), forma_pagamento: 'PAGAMENTO_FATO_GERADOR', guia: { tipo: 'DOCUMENTO_ESTADUAL', numero: '2400000012345', valor: 2040, vencimento: dia(4), pagamento: dia(4) }, observacao: 'Guia paga na retirada da carga' });
  const [compensada] = await incluir([78002], { tipo: 'IMPORTACAO', forma_pagamento: 'COMPENSACAO_SALDO' });
  if (compensada) await u.api('PUT', `/contabil_icms_rs/${compensada}`, { data_desembaraco: dia(10), forma_pagamento: 'COMPENSACAO_SALDO', autorizacao: '20260001234' });
  await incluir([78003], { tipo: 'IMPORTACAO', forma_pagamento: 'SISTEMA_ESPECIAL' });
  ctx.contagem['Notas do RS (importação e antecipação)'] = compras.length + importacoes.length;
}

async function santaCatarina(ctx, ano, mes) {
  const P = (t) => u.T('principal', t);
  const C = (t) => u.T('publico', t);
  if (!(await u.existeTabela('principal', 'sped_regra_uf'))) { ctx.avisos.push('SPED Fiscal: sem a tabela sped_regra_uf (rode scripts_banco/script_sped_regra_uf.sql).'); return; }
  const dia = (d) => `${ano}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const cnpj = '11222333002125';
  const [empresa] = await u.sql(`SELECT FILIAL FROM ${P('empresas')} WHERE FILIAL = ?`, [SC]);
  if (!empresa) {
    await copiar('principal', 'empresas', 'FILIAL = 1', { FILIAL: SC, RAZAO_SOCIAL: 'Exemplo Comércio Eletrônico Catarinense Ltda', NOME_FANTASIA: 'Exemplo Santa Catarina', NOME_REDUZ: 'Ex. SC', CNPJ: '11.222.333/0021-25', INSCRICAO: '250000012',
      ENDERECO: 'Rua das Rendeiras', NUMERO: '200', BAIRRO: 'Centro', CEP: '88010-000', CIDADE: 'Florianópolis', ESTADO: 'SC', COD_CIDADE_IBGE: 4205407, SPED_E116: '1449', SPED_REG1926: '1449' });
    await u.inserir('principal', 'usuario_filial', [{ LIG_ID_USUARIO: 1, LIG_ID_FILIAL: SC, PRIORIDADE: 21 }]);
    for (const codigo of [3, 8]) await copiar('principal', 'transacoes', `FILIAL = 1 AND CODIGO = ${codigo}`, { FILIAL: SC }, 'ID');
    await copiar('principal', 'series', "FILIAL = 1 AND SERIE = '1' AND MODELO = '55' AND ORIGEM = 'P'", { FILIAL: SC }, 'CODIGO');
    await u.sql(`INSERT INTO ${P('empresa_parametros')} (empresa_id, sped_ttd_478, sped_dia_venc_icms) VALUES (?, 'S', 10)`, [SC]);
  }
  const [serie] = await u.sql(`SELECT CODIGO FROM ${P('series')} WHERE FILIAL = ? AND MODELO = '55'`, [SC]);
  const clientes = [];
  for (const [nome, cidade, estado, ibge] of [['Beatriz Fonseca Exemplo', 'Belo Horizonte', 'MG', 3106200], ['Caio Nogueira Exemplo', 'Salvador', 'BA', 2927408]]) {
    let [c] = await u.sql(`SELECT CODIGO FROM ${C('cad_clie')} WHERE NOME = ?`, [nome]);
    if (!c) {
      await copiar('publico', 'cad_clie', 'CODIGO = 2', { NOME: nome, APELIDO: '', FIS_JUR: 'F', CPF: u.cpf(), RG: '', ENDERECO: 'Rua Exemplo', NUMERO: '10', BAIRRO: 'Centro', CEP: '00000-000', CIDADE: cidade, ESTADO: estado,
        COD_CIDADE_IBGE: ibge, TELEFONE_COM: '', CELULAR: '', ENDERECO_E: '', NUMERO_E: '', COMPLEMENTO_E: '', BAIRRO_E: '', CIDADE_E: '', ESTADO_E: '', CEP_E: '00000-000', EMAIL: 'cliente@example.com', EMAIL_FISCAL: '', CONTRIB: 'N', CONSUMIDOR_FINAL: 'S', HELENA_ID: null }, 'CODIGO');
      [c] = await u.sql(`SELECT CODIGO FROM ${C('cad_clie')} WHERE NOME = ?`, [nome]);
    }
    clientes.push({ codigo: c.CODIGO, estado, cidade });
  }
  const [modelo] = await u.sql(`SELECT N.CODIGO FROM ${P('cad_nf')} N JOIN ${P('mvto_produtos')} M ON M.CHAVE_MVTO = N.CODIGO AND M.ITEM = 1 AND M.TIPO = 'F'
    WHERE N.FILIAL = 1 AND N.TRANSACAO = 3 AND N.SITUACAO_NFE = 'A' ORDER BY N.CODIGO LIMIT 1`);
  if (!modelo) { ctx.avisos.push('SPED Fiscal: falta a venda para fora do estado, modelo das notas de Santa Catarina.'); return; }
  const item = (produto, quantidade, preco, aliquota, cfop = '6.108', cst = '000') => {
    const total = quantidade * preco;
    return { produto, quantidade, preco, total, cst, cfop, base: aliquota ? total : 0, icms: Math.round(total * aliquota) / 100, baseSt: 0, st: 0 };
  };
  const lancar = (numero, transacao, d, cliente, itens, x = {}) => nota({ modelo: modelo.CODIGO, transacao, numero, data: dia(d), cnpj, filial: SC, uf: '42', itens,
    cabecalho: { SERIE: serie.CODIGO, CLI_FOR: 'C', CODIGO_CLI_FOR: cliente.codigo, ESTADO_CLI_FOR: cliente.estado, CIDADE_CLI_FOR: cliente.cidade, VALOR_FRETE: 0, DESC_PROD: 0, OBSERVACOES: 'Demo TTD 478', ...x } });
  const venda = await lancar(66001, 3, 4, clientes[0], [item(1, 10, 100, 12), item(2, 5, 200, 4, '6.108', '100')]);
  await lancar(66002, 3, 9, clientes[1], [item(1, 8, 100, 7)]);
  await lancar(66003, 3, 15, clientes[0], [item(1, 3, 99.99, 12), item(2, 1, 20, 0, '6.910', '041')]);
  const devolucao = await lancar(66101, 8, 20, clientes[0], [item(1, 2, 100, 12, '2.202')]);
  if (venda && devolucao) await u.inserir('principal', 'fatur_refer', [{ REFERENCIADOR: devolucao.codigo, REFERENCIADO: venda.codigo }]);
  await u.api('POST', '/contabil_espelho_fiscal/sincronizar', { filiais: [SC], mes: `${ano}-${String(mes).padStart(2, '0')}` }, { tolerar: true });
  ctx.contagem['Notas do TTD 478 (SC)'] = 4;
}

async function geracoes(ctx, ano, mes) {
  if (!(await u.existeTabela('principal', 'sped_geracao'))) {
    ctx.avisos.push('SPED Fiscal: sem a tabela sped_geracao (rode scripts_banco/script_sped_geracao.sql).');
    return;
  }
  const doMes = async () => {
    const l = await u.api('GET', `/contabil_sped_fiscal?filial=1&ano=${ano}&mes=${mes}&limit=-1`, undefined, { tolerar: true });
    return (l && l.data) || [];
  };
  const gerar = async (finalidade) => {
    const r = await u.api('POST', '/contabil_sped_fiscal/gerar', { filial: 1, ano, mes, finalidade, opcoes: { perfil: 'A' } }, { tolerar: true });
    if (!r || !r.id) return null;
    const g = await aguardar(r.id);
    if (!g || g.situacao !== 'C') ctx.avisos.push(`SPED Fiscal: a geração ${r.id} (${finalidade === '1' ? 'substituto' : 'original'}) terminou em ${g ? g.situacao : 'P'}.`);
    return g;
  };
  let lista = await doMes();
  let original = lista.find((g) => g.finalidade === '0' && g.situacao === 'T');
  if (!original) {
    const concluida = lista.find((g) => g.finalidade === '0' && g.situacao === 'C') || await gerar('0');
    if (concluida && concluida.situacao === 'C') {
      const recibo = `${u.dia(-3).replace(/-/g, '').slice(2)}.00.00.${String(concluida.id).padStart(4, '0')}-1`; // número fictício
      await u.api('PUT', `/contabil_sped_fiscal/${concluida.id}/transmitida`, { data: u.dia(-3), recibo }, { tolerar: true });
      lista = await doMes();
      original = lista.find((g) => g.id === concluida.id && g.situacao === 'T');
    }
  }
  if (original && !lista.some((g) => g.finalidade === '1' && g.situacao === 'C')) await gerar('1');
  lista = await doMes();
  ctx.contagem[`Arquivos do SPED Fiscal (${String(mes).padStart(2, '0')}/${ano})`] = lista.length;
}

async function gerar(ctx) {
  for (const tabela of ['cad_nf_espelho', 'sped_fiscal_creditos']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push(`SPED Fiscal: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  const { ano, mes } = mesPassado();
  await exportacaoEnergia(ctx, ano, mes);
  await santaCatarina(ctx, ano, mes);
  await rioGrandeDoSul(ctx, ano, mes);
  await cadastros(ctx, ano, mes);
  await creditos(ctx);
  await beneficios(ctx);
  await geracoes(ctx, ano, mes);
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(ctx.contagem);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
