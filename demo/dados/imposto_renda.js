// Imobiliária > Imposto de renda (Consulta imposto de renda e Informe de rendimentos): cenário fictício para os prints e os
// testes da tela, no ano-calendário passado (A = ano atual - 1) e um pouco do anterior (A - 1):
//   - quatro imóveis "Demo 9xx" da empresa 1, com locação, aluguel faturado nas ordens de aluguel "Demo IRPF - aluguéis
//     MM/AAAA", título a receber PAGO e ligado ao movimento (locacao_ct_receb) e, para os repassados, o repasse pago ao
//     proprietário nas ordens "Demo IRPF - repasse MM/AAAA" (RA, TA e IR, pré-nota e título a pagar pago):
//       * Loja Demo 901 (Rogério Almeida Fontes, desconto de pontualidade) — os 12 meses de A e novembro/dezembro de A - 1;
//       * Sala Demo 902 (Helena Prado Martins, locatário pessoa jurídica que retém I.R.) — os 12 meses; em maio a EMPRESA
//         ASSUME o I.R. (lançamento de I.R. com valor zero): a linha de maio sai em nome da empresa;
//       * Loja Demo 903 (Rogério) — aluguel NÃO repassado (REPASSAR = N), de julho a dezembro: sai na Dimob da empresa
//         (o proprietário "empresa": fornecedor "Comercial Exemplo Ltda", com o CNPJ da empresa 1);
//       * Sala Demo 904 (Helena) — março a junho; o aluguel de março foi pago em DUAS parcelas (março e abril): entra na
//         Dimob de abril, quando foi quitado;
//   - o proprietário e o cliente "empresa" (Comercial Exemplo Ltda, CNPJ da empresa 1): o fornecedor é o da Dimob dos
//     aluguéis não repassados e o cliente é o locatário dos meses em que a empresa assume o I.R.;
//   - ordens IRPF criadas e movimento GERADO pela API demo (auditoria real): empresa 1 em A e A - 1, e a empresa 2 em A
//     sem movimento;
//   - a nota de serviço da taxa de administração de cada repasse (série SV, em nome do proprietário, cadastrado também
//     como cliente): as "notas fiscais do proprietário" da Consulta Dimob;
//   - na Sala 902 o par fica com a empresa (assumiu o I.R. em maio) e os outros 11 meses são de outro locatário sem par
//     próprio: a Consulta Dimob mostra os 12 meses no par;
//   - Loja Demo 905 (outubro a dezembro): locatário com nome de mais de 60 letras e de Cascavel (fora da tabela de municípios do
//     arquivo da Dimob);
//   - Rafael Tavares (3) sem as permissões 458, 461 e 462: a tela, o menu e as ações mostram o aviso.
// Reexecutável: as ordens IRPF e o movimento IRPF do demo, os imóveis "Demo 9xx" e as ordens "Demo IRPF ..." são recriados.
const u = require('./util');

const PREFIXO = 'Demo IRPF';
const CNPJ_EMPRESA = '11.222.333/0001-81';

async function clonar(banco, tabela, chave, base, campos) {
  const T = u.T;
  const [existe] = await u.sql(`SELECT CODIGO FROM ${T(banco, tabela)} WHERE ${chave} = ?`, [campos[chave]]);
  if (existe) {
    await u.sql(`UPDATE ${T(banco, tabela)} SET ${Object.keys(campos).map((c) => `\`${c}\` = ?`).join(', ')} WHERE CODIGO = ?`, [...Object.values(campos), existe.CODIGO]);
    return existe.CODIGO;
  }
  const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND EXTRA NOT LIKE '%auto_increment%'`,
    [`${u.PREFIXO}_${banco}`, tabela])).map((x) => x.c);
  const valores = cols.map((c) => (campos[c] !== undefined ? '?' : `\`${c}\``));
  const params = cols.filter((c) => campos[c] !== undefined).map((c) => campos[c]);
  const r = await u.sql(`INSERT INTO ${T(banco, tabela)} (${cols.map((c) => `\`${c}\``).join(', ')}) SELECT ${valores.join(', ')} FROM ${T(banco, tabela)} WHERE CODIGO = ?`,
    [...params, base]);
  return r.insertId;
}

async function limpar(T) {
  // Só este módulo cria ordens e movimento IRPF no demo
  for (const t of ['mvto_irpf_dimob', 'mvto_irpf_cnpj', 'ordens_irpf']) await u.sql(`DELETE FROM ${T('principal', t)}`);
  await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'ordens_irpf'`).catch(() => {});
  const ordens = (await u.sql(`SELECT ID_ORDEM id FROM ${T('principal', 'ordens_contrato_adm')} WHERE DESCRICAO LIKE ?`, [`${PREFIXO}%`])).map((o) => o.id);
  if (ordens.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO IN (SELECT LIG_CODIGO_CT_PAGAR FROM ${T('principal', 'contrato_adm_ct_pagar')}
      WHERE LIG_ID_ORDEM_ADM IN (?) AND LIG_CODIGO_CT_PAGAR > 0)`, [ordens]);
    await u.sql(`DELETE FROM ${T('principal', 'contrato_adm_ct_pagar')} WHERE LIG_ID_ORDEM_ADM IN (?)`, [ordens]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (SELECT LIG_CODIGO_NF FROM ${T('principal', 'prenota_servico')}
      WHERE LIG_ID_ORDEM_ADM IN (?) AND LIG_CODIGO_NF > 0)`, [ordens]);
    for (const t of ['mvto_contrato_adm', 'prenota_servico']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE LIG_ID_ORDEM_ADM IN (?)`, [ordens]);
    await u.sql(`DELETE FROM ${T('principal', 'ordens_contrato_adm')} WHERE ID_ORDEM IN (?)`, [ordens]);
  }
  const ordensLoc = (await u.sql(`SELECT ID_ORDEM id FROM ${T('principal', 'ordens_locacao_parcelas')} WHERE DESCRICAO LIKE ?`, [`${PREFIXO}%`])).map((o) => o.id);
  if (ordensLoc.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (SELECT LIG_CODIGO_CT_RECEB FROM ${T('principal', 'locacao_ct_receb')}
      WHERE LIG_ID_ORDEM_LOCACAO IN (?))`, [ordensLoc]);
    await u.sql(`DELETE FROM ${T('principal', 'locacao_ct_receb')} WHERE LIG_ID_ORDEM_LOCACAO IN (?)`, [ordensLoc]);
    await u.sql(`DELETE FROM ${T('principal', 'mvto_locacoes')} WHERE LIG_ID_ORDEM IN (?)`, [ordensLoc]);
    await u.sql(`DELETE FROM ${T('principal', 'ordens_locacao_parcelas')} WHERE ID_ORDEM IN (?)`, [ordensLoc]);
  }
  const caixas = (await u.sql(`SELECT ID_BOX id FROM ${T('principal', 'boxes')} WHERE NUMERO LIKE '% Demo 90%'`)).map((b) => b.id);
  if (caixas.length) {
    const locs = (await u.sql(`SELECT DISTINCT LIG_ID_LOCACAO id FROM ${T('principal', 'locacao_imoveis')} WHERE LIG_ID_IMOVEL IN (?) AND TIPO_IMOVEL = 'B'`, [caixas])).map((l) => l.id);
    await u.sql(`DELETE FROM ${T('principal', 'locacao_imoveis')} WHERE LIG_ID_IMOVEL IN (?) AND TIPO_IMOVEL = 'B'`, [caixas]);
    if (locs.length) await u.sql(`DELETE FROM ${T('principal', 'locacoes')} WHERE ID_LOCACAO IN (?)`, [locs]);
    await u.sql(`DELETE FROM ${T('principal', 'boxes')} WHERE ID_BOX IN (?)`, [caixas]);
  }
}

const p2 = (n) => String(n).padStart(2, '0');
const dt = (ano, mes, dia) => `${ano}-${p2(mes)}-${p2(dia)}`;
const centavos = (v) => Math.round(v * 100) / 100;
const moedaBr = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function gerar(ctx) {
  const T = u.T;
  for (const [banco, tabela] of [['principal', 'ordens_irpf'], ['principal', 'mvto_irpf_dimob'], ['principal', 'mvto_irpf_cnpj'], ['principal', 'locacao_ct_receb']]) {
    if (!(await u.existeTabela(banco, tabela))) { ctx.avisos.push(`Imposto de renda: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  await limpar(T);
  const A = new Date().getFullYear() - 1;
  const [empresa1] = await u.sql(`SELECT CNPJ FROM ${T('principal', 'empresas')} WHERE FILIAL = 1`);
  const [filial2] = await u.sql(`SELECT FILIAL f FROM ${T('principal', 'empresas')} WHERE FILIAL = 2`);
  const [tipoAdm] = await u.sql(`SELECT ID_TIPO FROM ${T('principal', 'box_tipoadmin')} WHERE LIG_ID_FILIAL = 1 AND TIPOADM = 'A' LIMIT 1`);
  const [tipoRec] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL = 1 AND COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} ORDER BY CODIGO LIMIT 1`);
  const [servico] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_serv')} ORDER BY CODIGO LIMIT 1`);
  const [fornBase] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 1`);
  const [clieBase] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const locatarios = (await u.sql(`SELECT CODIGO c, TRIM(NOME) n FROM ${T('publico', 'cad_clie')} WHERE COALESCE(ATIVO, 'S') <> 'N' AND LENGTH(CPF) = 18
    AND CPF <> ? ORDER BY CODIGO LIMIT 4`, [CNPJ_EMPRESA]));
  if (!empresa1 || String(empresa1.CNPJ).trim() !== CNPJ_EMPRESA || !tipoRec || !plano || !fornBase || !clieBase || locatarios.length < 4) {
    ctx.avisos.push('Imposto de renda: faltam a empresa 1 (CNPJ 11.222.333/0001-81), tipo de recebimento, plano financeiro ou clientes pessoa jurídica no demo.');
    return;
  }

  // Proprietários pessoa física (fictícios) e o proprietário/cliente "empresa" (CNPJ da empresa 1)
  const rogerio = await clonar('publico', 'cad_forn', 'RAZAO_SOCIAL', fornBase.CODIGO, {
    RAZAO_SOCIAL: 'Rogerio Almeida Fontes', NOME_FANTASIA: 'Rogerio Almeida Fontes', CNPJ: '418.257.630-55', EMAIL: '', ATIVO: 'S',
  });
  const [helenaJa] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL = 'Helena Prado Martins'`);
  const helena = helenaJa ? helenaJa.CODIGO : await clonar('publico', 'cad_forn', 'RAZAO_SOCIAL', fornBase.CODIGO, {
    RAZAO_SOCIAL: 'Helena Prado Martins', NOME_FANTASIA: 'Helena Prado Martins', CNPJ: '284.613.950-07', EMAIL: '', ATIVO: 'S',
  });
  const propEmpresa = await clonar('publico', 'cad_forn', 'RAZAO_SOCIAL', fornBase.CODIGO, {
    RAZAO_SOCIAL: 'Comercial Exemplo Ltda', NOME_FANTASIA: 'Exemplo Materiais de Construção', CNPJ: CNPJ_EMPRESA, ATIVO: 'S',
  });
  const clienteEmpresa = await clonar('publico', 'cad_clie', 'NOME', clieBase.CODIGO, {
    NOME: 'Comercial Exemplo Ltda', APELIDO: 'Exemplo Materiais de Construção', CPF: CNPJ_EMPRESA, ATIVO: 'S',
  });
  const nomes = { [rogerio]: 'Rogerio Almeida Fontes', [helena]: 'Helena Prado Martins' };
  // Arquivo da Dimob: código do município do declarante (Maringá na tabela da Receita) no cadastro da empresa 1
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET DIMOB_COD_MUNICIPIO = 7691 WHERE FILIAL = 1`).catch(() => null);
  const NOME_LONGO = 'Distribuidora Paranaense de Materiais Elétricos e Hidráulicos para Construção Ltda';
  const locatarioLongo = await clonar('publico', 'cad_clie', 'NOME', clieBase.CODIGO, {
    NOME: NOME_LONGO, APELIDO: 'Distribuidora Paranaense', CPF: '45.723.174/0001-10', ATIVO: 'S', ENDERECO: 'Rua Paraná', NUMERO: '1500',
    CEP: '85810-010', CIDADE: 'Cascavel', ESTADO: 'PR',
  });
  // Os proprietários também como clientes: as notas de serviço da taxa de administração saem em nome deles (Consulta Dimob > notas)
  const clienteDe = {
    [rogerio]: await clonar('publico', 'cad_clie', 'NOME', clieBase.CODIGO, { NOME: 'Rogerio Almeida Fontes', APELIDO: 'Rogerio Fontes', CPF: '418.257.630-55', ATIVO: 'S' }),
    [helena]: await clonar('publico', 'cad_clie', 'NOME', clieBase.CODIGO, { NOME: 'Helena Prado Martins', APELIDO: 'Helena Martins', CPF: '284.613.950-07', ATIVO: 'S' }),
  };
  const [serieSv] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'series')} WHERE FILIAL = 1 AND SERIE = 'SV' ORDER BY CODIGO LIMIT 1`);
  const [ultimaNf] = await u.sql(`SELECT COALESCE(MAX(NUMERO_NF), 0) n FROM ${T('principal', 'cad_nf')} WHERE SERIE = ?`, [serieSv ? serieSv.c : 0]);
  let numeroNf = Math.max(Number(ultimaNf.n) || 0, 9000);

  // Imóveis e locações
  const IMOVEIS = [
    // número, proprietário, locatário, aluguel, desconto, repassar, meses de A, I.R. retido
    ['Loja Demo 901', rogerio, locatarios[0], 4200, 100, 'S', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 0],
    ['Sala Demo 902', helena, locatarios[1], 6500, 0, 'S', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 487.5],
    ['Loja Demo 903', rogerio, locatarios[2], 2800, 0, 'N', [7, 8, 9, 10, 11, 12], 0],
    ['Sala Demo 904', helena, locatarios[3], 3100, 0, 'S', [3, 4, 5, 6], 0],
    // Arquivo da Dimob: locatário com nome de mais de 60 letras (cortado no arquivo) e cidade fora da tabela de municípios
    ['Loja Demo 905', rogerio, { c: locatarioLongo, n: NOME_LONGO }, 1800, 0, 'S', [10, 11, 12], 0],
  ];
  const imovel = {};
  const locacao = {};
  for (const [numero, , loc, valor] of IMOVEIS) {
    imovel[numero] = await u.inserir('principal', 'boxes', [{
      NUMERO: numero, LIG_ID_FILIAL: 1, LIG_ID_TIPOADMIN: tipoAdm ? tipoAdm.ID_TIPO : 0, ENDERECO_END: 'Avenida Brasil', NUMERO_END: '900', DATA_CADASTRO: `${A - 2}-06-01`,
    }]);
    locacao[numero] = await u.inserir('principal', 'locacoes', [{
      LIG_ID_FILIAL: 1, LIG_ID_LOCATARIO: loc.c, TOTAL_LOCACAO: valor, ATIVO: 'True', DATA_VIGENCIA_INICIAL: `${A - 2}-07-01`, DATA_VIGENCIA_FINAL: `${A + 2}-06-30`,
      DIA_VENCIMENTO: 10, QTDE_PARCELAS: 48, DURACAO_CONTRATO: 4, DATA_APROVACAO: `${A - 2}-07-01`, DATA_CADASTRO: `${A - 2}-06-20`, DATA_ALTERACAO: `${A - 2}-06-20`,
    }]);
    await u.inserir('principal', 'locacao_imoveis', [{ LIG_ID_LOCACAO: locacao[numero], LIG_ID_IMOVEL: imovel[numero], TIPO_IMOVEL: 'B', VALOR_LOCACAO: valor, MENSAL_ANUAL: 'M' }]);
  }

  let doc = 1;
  const titulo = (cliente, valor, venc, pgto, historico) => u.inserir('financeiro', 'ct_receb', [{
    FILIAL: 1, DOCUMENTO: '', CLIENTE: cliente, VALOR: valor, VENCIMENTO: venc, VALOR_PAGO: pgto ? valor : 0, DATA_PGTO: pgto || '0000-00-00',
    TIPO_RECEBIMENTO: tipoRec.CODIGO, PARCIAL: 'N', DATA_LANCAMENTO: venc, AGRUP_DESTINO: 0, AGRUP_ORIGEM: 0,
    // o desktop grava o histórico (BLOB) em latin1
    HISTORICO: Buffer.from(historico, 'latin1'),
  }]);

  /** Um mês de aluguel: ordem de aluguel, movimento, título(s) pago(s) e ligação; o repasse vem depois, por mês. */
  const meses = [];
  const ordensAluguel = new Map();
  const ordemAluguel = async (ano, mes) => {
    const chave = `${ano}-${mes}`;
    if (!ordensAluguel.has(chave)) {
      ordensAluguel.set(chave, await u.inserir('principal', 'ordens_locacao_parcelas', [{
        DESCRICAO: `${PREFIXO} - aluguéis ${p2(mes)}/${ano}`, TOTAL_VALOR: 0, LIG_ID_FILIAL: 1, VENCIMENTO_INICIAL: dt(ano, mes, 1), VENCIMENTO_FINAL: dt(ano, mes, 28),
        SITUACAO: 'F', DATA_REFER_FATUR: dt(ano, mes, 28), DATA_CADASTRO: dt(ano, mes, 1), DATA_ALTERACAO: dt(ano, mes, 1), CONSIDERAR_PARCELAS: 'S', DATA_FATURAMENTO: dt(ano, mes, 2),
      }]));
    }
    return ordensAluguel.get(chave);
  };
  const aluguel = async ({ numero, prop, loc, valor, desconto, repassar, ano, mes, ir, empresaAssume, parcelas }) => {
    const oa = await ordemAluguel(ano, mes);
    const liquido = centavos(valor - desconto);
    const historico = `${numero} REF: ${mes}/${ano} PROP: ${nomes[prop]} LOC: ${loc.n} ALU: ${moedaBr(liquido)} Ordem: ${oa}`;
    const mvto = await u.inserir('principal', 'mvto_locacoes', [{
      EXERCICIO: ano, COMPETENCIA: mes, LIG_ID_LOCACAO: locacao[numero], LIG_ID_IMOVEL: imovel[numero], TIPO_IMOVEL: 'B', LIG_ID_PROPRIETARIO: prop,
      TIPO_LANCAMENTO: 'P', VALOR: valor, VALOR_ALUGUEL: valor, VALOR_DESCONTO: desconto, BASE_CALCULO_IR: liquido, DEB_CRE: 'C', REPASSAR: repassar, DECIMO: 'N',
      PARCELA: mes, LIG_ID_ORDEM: oa, LIG_CODIGO_CT_RECEB: 0, DEFINITIVO: 'S', SITUACAO_REPASSE: 'A', OBSERVACAO: historico, DATA_LANCAMENTO: dt(ano, mes, 2),
      DATA_REFER: `${p2(mes)}/${ano}`, ANO_DIMOB: 0, LIG_ID_MVTO_DIMOB: 0,
    }]);
    // Títulos: um, pago no dia 10; ou em parcelas (valor, data do pagamento)
    const partes = parcelas || [[liquido, dt(ano, mes, 10)]];
    let primeiro = 0;
    for (const [v, pgto] of partes) {
      const cr = await titulo(loc.c, v, dt(ano, mes, 10), pgto, historico);
      await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET DOCUMENTO = ? WHERE CODIGO = ?`, [`IRPF${p2(doc++)}/${prop}/${mes}`, cr]);
      await u.inserir('principal', 'locacao_ct_receb', [{
        LIG_ID_ORDEM_LOCACAO: oa, LIG_CODIGO_CT_RECEB: cr, LIG_ID_MVTO_LOCA: mvto, LIG_ID_PROPRIETARIO: prop, SITUACAO_REPASSE: 'F', BAIXA_PARCIAL: 'N', DECIMO: 'N',
        LIG_ID_ORDEM_CONTRATO_ADM: 0, LIG_ID_LOCACAO: locacao[numero], LIG_ID_IMOVEL: imovel[numero], ANO_DIMOB: 0, LIG_ID_MVTO_DIMOB: 0,
      }]);
      if (!primeiro) primeiro = cr;
    }
    await u.sql(`UPDATE ${T('principal', 'mvto_locacoes')} SET LIG_CODIGO_CT_RECEB = ? WHERE ID_CONTROLE = ?`, [primeiro, mvto]);
    // I.R. retido pelo locatário (o desktop grava com REPASSAR = N); "empresa assume": valor zero, o original em VALOR_ORIGINAL
    if (ir) {
      await u.inserir('principal', 'mvto_locacoes', [{
        EXERCICIO: ano, COMPETENCIA: mes, LIG_ID_LOCACAO: locacao[numero], LIG_ID_IMOVEL: imovel[numero], TIPO_IMOVEL: 'B', LIG_ID_PROPRIETARIO: prop,
        TIPO_LANCAMENTO: 'IR', VALOR: empresaAssume ? 0 : ir, VALOR_ORIGINAL: ir, VALOR_ALUGUEL: 0, VALOR_DESCONTO: 0, BASE_CALCULO_IR: liquido, DEB_CRE: 'D',
        REPASSAR: 'N', DECIMO: 'N', PARCELA: mes, LIG_ID_ORDEM: oa, LIG_CODIGO_CT_RECEB: 0, DEFINITIVO: 'S', SITUACAO_REPASSE: 'A',
        OBSERVACAO: `I.R. ${numero} REF: ${mes}/${ano}${empresaAssume ? ' (empresa assume)' : ''}`, DATA_LANCAMENTO: dt(ano, mes, 2), ANO_DIMOB: 0, LIG_ID_MVTO_DIMOB: 0,
      }]);
    }
    if (repassar === 'S') meses.push({ numero, prop, valor, desconto, ano, mes: parcelas ? 4 : mes, oa, ir });
  };

  for (const [numero, prop, loc, valor, desconto, repassar, mesesA, ir] of IMOVEIS) {
    for (const mes of mesesA) {
      await aluguel({
        // Sala 904: março de R$ 3.000,00 (o repasse de março sai junto com o de abril; valores iguais na mesma ordem
        // seriam somados uma vez só pelo SELECT DISTINCT do informe, como no desktop)
        numero, prop, loc, valor: numero === 'Sala Demo 904' && mes === 3 ? 3000 : valor, desconto, repassar, ano: A, mes, ir,
        empresaAssume: numero === 'Sala Demo 902' && mes === 5,
        // Sala 904: o aluguel de março pago em duas parcelas, a segunda em abril
        parcelas: numero === 'Sala Demo 904' && mes === 3 ? [[1500, dt(A, 3, 10)], [1500, dt(A, 4, 8)]] : null,
      });
    }
  }
  // Ano anterior: novembro e dezembro da Loja 901
  for (const mes of [11, 12]) {
    await aluguel({ numero: 'Loja Demo 901', prop: rogerio, loc: locatarios[0], valor: 4000, desconto: 100, repassar: 'S', ano: A - 1, mes, ir: 0 });
  }

  // Repasse pago ao proprietário no dia 15 de cada mês: ordem de repasse, RA + TA (10%) + I.R., pré-nota e título pago
  const porMes = new Map();
  for (const m of meses) {
    const chave = `${m.ano}-${m.mes}`;
    if (!porMes.has(chave)) porMes.set(chave, []);
    porMes.get(chave).push(m);
  }
  for (const [chave, lista] of porMes) {
    const [ano, mes] = chave.split('-').map(Number);
    const pgto = dt(ano, mes, 15);
    const ordem = await u.inserir('principal', 'ordens_contrato_adm', [{
      DESCRICAO: `${PREFIXO} - repasse ${p2(mes)}/${ano}`, LIG_ID_FILIAL: 1, SITUACAO: 'F', DATA_REFER_FATUR: dt(ano, mes, 28), DATA_PGTO_INICIAL: dt(ano, mes, 1),
      DATA_PGTO_FINAL: dt(ano, mes, 28), DATA_CADASTRO: dt(ano, mes, 12), DATA_ALTERACAO: dt(ano, mes, 12), DATA_FATURAMENTO: dt(ano, mes, 12),
      DATA_LANCAMENTO: dt(ano, mes, 12), DATA_VENCIMENTO: pgto, TOTAL_VALOR: 0, LIG_ID_PLANO_FINANCEIRO: plano.CODIGO, LIG_ID_TIPO_RECEBIMENTO: tipoRec.CODIGO,
      CONSIDERAR_TITULOS: 'S',
    }]);
    let totalOrdem = 0;
    for (const prop of [...new Set(lista.map((m) => m.prop))]) {
      let liquido = 0;
      let taxaTotal = 0;
      const lancamentos = [];
      for (const m of lista.filter((x) => x.prop === prop)) {
        const aluguelLiquido = centavos(m.valor - m.desconto);
        const taxa = centavos(aluguelLiquido * 0.1);
        lancamentos.push({ m, tipo: 'RA', valor: aluguelLiquido, aluguel: m.valor, desconto: m.desconto, dc: 'C' });
        lancamentos.push({ m, tipo: 'TA', valor: taxa, dc: 'D' });
        if (m.ir) lancamentos.push({ m, tipo: 'IR', valor: m.ir, dc: 'D' });
        liquido += aluguelLiquido - taxa - (m.ir || 0);
        taxaTotal += taxa;
      }
      liquido = centavos(liquido);
      totalOrdem += liquido;
      const prenota = await u.inserir('principal', 'prenota_servico', [{
        LIG_ID_FILIAL: 1, LIG_ID_PROPRIETARIO: prop, LIG_ID_ORDEM_ADM: ordem, TOTAL_SERVICO: centavos(taxaTotal), TOTAL_REPASSE: liquido, DEFINITIVO: 'S',
        DATA_CADASTRO: dt(ano, mes, 12), HISTORICO: `Repasse ${p2(mes)}/${ano} ordem ${ordem}`, LIG_ID_SERVICO: servico ? servico.c : 0, LIG_ID_PLANOFINANCEIRO: plano.CODIGO,
        CFOP: '5.933', RETER_PIS_COFINS: 'N', RETER_ISS: 'N', CST_COFINS: '01', CST_PIS: '01', VALOR_IRRF: 0, VALOR_PIS: 0, VALOR_COFINS: 0, VALOR_CSLL: 0,
      }]);
      if (serieSv) {
        const nf = await u.inserir('principal', 'cad_nf', [{
          FILIAL: 1, SERIE: serieSv.c, NUMERO_NF: ++numeroNf, CLI_FOR: 'C', VEND1: 1, CODIGO_CLI_FOR: clienteDe[prop], DATA_EMISSAO: dt(ano, mes, 12),
          DATA_SAIDA_ENTRADA: dt(ano, mes, 12), CANCELADA: 'N', TOTAL_NF: centavos(taxaTotal), TOTAL_SERVICOS: centavos(taxaTotal), IRRF: 0, PIS_DEST: 0,
          COFINS_DEST: 0, CSLL_DEST: 0,
        }]);
        const aluguelBruto = centavos(lancamentos.filter((l) => l.tipo === 'RA').reduce((x, l) => x + l.valor, 0));
        await u.sql(`UPDATE ${T('principal', 'prenota_servico')} SET LIG_CODIGO_NF = ?, TOTAL_ALUGUEL = ?, TOTAL_EXTRA = 0, TOTAL_DESCONTO = 0, TOTAL_OUTROS = 0
          WHERE ID = ?`, [nf, aluguelBruto, prenota]);
      }
      for (const l of lancamentos) {
        await u.inserir('principal', 'mvto_contrato_adm', [{
          EXERCICIO: ano, COMPETENCIA: mes, LIG_ID_PROPRIETARIO: prop, VALOR: l.valor, DEB_CRE: l.dc,
          OBSERVACAO: `${l.m.numero} REF: ${l.m.mes}/${l.m.ano} Ordem Repasse ${ordem}`, DATA_LANCAMENTO: dt(ano, mes, 12), VENCIMENTO: pgto, DEFINITIVO: 'S',
          LIG_ID_ORDEM_ADM: ordem, TIPO_LANCAMENTO: l.tipo, LIG_ID_IMOVEL: imovel[l.m.numero], TIPO_IMOVEL: 'B', LIG_CODIGO_CT_RECEB_GERADOR: 0,
          VALOR_ALUGUEL: l.aluguel || 0, VALOR_DESCONTO: l.desconto || 0, BASE_CALCULO_IR: l.valor, LIG_ID_LOCACAO: locacao[l.m.numero], LIG_ID_ORDEM_LOCACAO: l.m.oa,
          PERC_TAXA_ADM: l.tipo === 'TA' ? 10 : 0, LIG_ID_SERVICO: servico ? servico.c : 0, DECIMO: 'N', LIG_ID_PRENOTA: prenota, ANO_DIMOB: 0, LIG_ID_MVTO_DIMOB: 0,
        }]);
      }
      const pagar = await u.inserir('financeiro', 'ct_pagar', [{
        FILIAL: 1, DOCUMENTO: `IRPFREP${p2(mes)}${String(ano).slice(2)}/${prop}`, FORNECEDOR: prop, VALOR: liquido, VENCIMENTO: pgto,
        HISTORICO: `REPASSE: ${mes}/${ano} PROP: ${nomes[prop]} ORDEM REPASSE: ${ordem}`, CENTRO_CUSTO: plano.CODIGO, SERIE: 0, DEPART: 0, VALOR_PAGO: liquido,
        DATA_PGTO: pgto, PARCIAL: 'N', DATA_LANCAMENTO: dt(ano, mes, 12), PARCELA: 1, ACEITE: ' ', TIPO_PAGAMENTO: tipoRec.CODIGO, COMPETENCIA: `${p2(mes)}/${ano}`,
        IMPRESSO: 'N', AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0, COMPRADOR: 1,
      }]);
      await u.inserir('principal', 'contrato_adm_ct_pagar', [{
        LIG_CODIGO_CT_PAGAR: pagar, LIG_CODIGO_CT_RECEB_GERADOR: 0, LIG_ID_ORDEM_ADM: ordem, LIG_ID_PRENOTA: prenota, BAIXA_PARCIAL: 'N', ANO_DIMOB: 0, LIG_ID_MVTO_DIMOB: 0,
      }]);
    }
    await u.sql(`UPDATE ${T('principal', 'ordens_contrato_adm')} SET TOTAL_VALOR = ? WHERE ID_ORDEM = ?`, [centavos(totalOrdem), ordem]);
  }

  // Ordens IRPF e geração pela API demo (auditoria real; a geração roda em segundo plano: espera terminar)
  await u.prepararApi();
  const ordens = {};
  for (const [filial, ano] of [[1, A - 1], [1, A], ...(filial2 ? [[2, A]] : [])]) {
    const r = await u.api('POST', '/imposto_renda', { filial, ano, exercicio_ir: ano + 1 }, { tolerar: true });
    if (r && r.id) ordens[`${filial}-${ano}`] = r.id;
  }
  const gerarEEsperar = async (id) => {
    const r = await u.api('POST', `/imposto_renda/${id}/gerar`, {}, { tolerar: true });
    if (!r) return;
    for (let i = 0; i < 120; i++) {
      await new Promise((ok) => setTimeout(ok, 1000));
      const a = await u.api('GET', `/imposto_renda/${id}/andamento`, undefined, { tolerar: true });
      if (a && !a.em_andamento) return;
    }
    ctx.avisos.push(`Imposto de renda: a geração da ordem ${id} não terminou em 2 minutos.`);
  };
  if (ordens[`1-${A - 1}`]) await gerarEEsperar(ordens[`1-${A - 1}`]);
  if (ordens[`1-${A}`]) await gerarEEsperar(ordens[`1-${A}`]);

  // Rafael (3) sem as permissões do imposto de renda: a tela e o menu mostram o aviso
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 3 AND (OPCOES LIKE '458.%' OR OPCOES LIKE '461.%' OR OPCOES LIKE '462.%')`);
  const [linhas] = await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'mvto_irpf_dimob')}`);
  ctx.contagem['Imposto de renda (ordens IRPF)'] = Object.keys(ordens).length;
  ctx.contagem['Imposto de renda (linhas do movimento)'] = Number(linhas.q);
  return { ordens, propEmpresa, clienteEmpresa, ano: A };
}

module.exports = { gerar };
