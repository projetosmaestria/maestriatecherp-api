// Contábil e Escrita > SPED > Gerar SPED Fiscal, Créditos de ICMS, ICMS ST e IPI e Indicadores de benefício: o mês
// passado da empresa 1 (o mesmo do espelho fiscal) pronto para gerar, com tudo fictício:
//   - cadastro: código IBGE das empresas 1 e 2, séries com o modelo fiscal (MOD_SINTEGRA) igual ao modelo da nota,
//     contador da empresa 1 com CPF gerado, endereço e município, códigos de receita das obrigações (1015, 1023,
//     1031, 1040: códigos fictícios) e dias de vencimento nos parâmetros da empresa;
//   - notas do mês com chave de acesso ficam autorizadas (SITUACAO_NFE A; C nas canceladas) e as sem CFOP no
//     cabeçalho recebem o CFOP do primeiro item, no faturamento e no espelho (para não criar diferença no espelho);
//   - regras de crédito pela API (compra para revenda credita só o ICMS, devolução credita ICMS e ST, uso e
//     consumo sem crédito; uma alterada, com histórico) e indicadores de benefício pela API (um alterado);
//   - gerações pela API: a original do mês, marcada como transmitida, e um substituto concluído.
// Reexecutável: o que já existe não é gravado de novo (as regras e os indicadores repetidos voltam 409 e são
// ignorados; com o mês já transmitido e o substituto concluído, não gera outra vez).
const u = require('./util');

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
