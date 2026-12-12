// Contábil e Escrita > Escrita fiscal > Espelho fiscal: o mês passado da empresa 1 sincronizado pela API, para a tela
// mostrar as quatro situações dos prints da wiki:
//   - Diferenças: uma nota de saída cancelada no faturamento depois de sincronizada (o espelho continua com ela ativa);
//   - Auditoria: uma nota de entrada com o IPI do cabeçalho maior que a soma dos itens (como uma edição antiga do desktop);
//   - Corrigir nota: o CST do PIS de um item de outra nota de entrada corrigido pela API (histórico de alterações);
//   - Recalcular: na primeira entrada do mês com transação tributada (a NF-e própria autorizada fica fora do recálculo), o recálculo gravado e depois o primeiro imposto calculado de um item reduzido em R$ 10,00 só no espelho
//     (o recálculo mostra a diferença);
//   - Pendentes: o mês atual fica sem sincronizar.
// As notas fictícias do demo não têm chave de acesso: as do mês ganham uma chave válida montada com os dados da própria nota
// (UF 41, CNPJ da empresa 1, modelo, série, número e dígito verificador), no faturamento e no espelho, menos a primeira
// (sem chave de propósito, para a Auditoria).
// Reexecutável: a sincronização só copia o que falta, e as alterações são regravadas com os mesmos valores.
const u = require('./util');
const { digitoChave } = require('../../services/contabil/espelho_fiscal_auditoria');

/** Chave de acesso fictícia e válida (44 dígitos com o dígito verificador) para a nota. */
function chaveDe(nota, cnpj) {
  const p = (v, t) => String(Number(v) || 0).padStart(t, '0').slice(-t);
  const aamm = String(nota.DATA_EMISSAO).slice(2, 4) + String(nota.DATA_EMISSAO).slice(5, 7);
  const base = `41${aamm}${cnpj}${p(nota.MODELO, 2)}${p(nota.SERIE, 3)}${p(nota.NUMERO_NF, 9)}1${p(nota.CODIGO, 8)}`;
  return base + digitoChave(base);
}

function mesPassado() {
  const [ano, mes] = u.dia(0).split('-').map(Number);
  return mes === 1 ? `${ano - 1}-12` : `${ano}-${String(mes - 1).padStart(2, '0')}`;
}

async function gerar(ctx) {
  const T = u.T;
  for (const tabela of ['cad_nf_espelho', 'mvto_produtos_espelho', 'mvto_tributos_espelho']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push(`Espelho fiscal: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  const mes = mesPassado();
  const sinc = await u.api('POST', '/contabil_espelho_fiscal/sincronizar', { filiais: [1], mes }, { tolerar: true });
  if (!sinc) { ctx.avisos.push(`Espelho fiscal: a sincronização de ${mes} não respondeu (API com o espelho fiscal?).`); return; }
  const [{ notas }] = await u.sql(`SELECT COUNT(*) notas FROM ${T('principal', 'cad_nf_espelho')}
    WHERE FILIAL = 1 AND DATE_FORMAT(DATA_SAIDA_ENTRADA, '%Y-%m') = ?`, [mes]);

  const [empresa] = await u.sql(`SELECT CNPJ FROM ${T('principal', 'empresas')} WHERE FILIAL = 1`);
  const cnpj = String((empresa && empresa.CNPJ) || '').replace(/\D/g, '').padStart(14, '0').slice(-14);
  const doMesComChave = await u.sql(`SELECT E.CODIGO, E.NUMERO_NF, TRIM(S.SERIE) SERIE, E.DATA_EMISSAO, S.MODELO FROM ${T('principal', 'cad_nf_espelho')} E
    JOIN ${T('principal', 'series')} S ON S.CODIGO = E.SERIE
    WHERE E.FILIAL = 1 AND DATE_FORMAT(E.DATA_SAIDA_ENTRADA, '%Y-%m') = ? AND S.MODELO IN ('55', '57', '65')
    ORDER BY E.CODIGO`, [mes]);
  for (const [i, nota] of doMesComChave.entries()) {
    const chave = i === 0 ? '' : chaveDe(nota, cnpj);
    for (const tabela of ['cad_nf', 'cad_nf_espelho']) {
      await u.sql(`UPDATE ${T('principal', tabela)} SET CHAVE_NFE = ? WHERE CODIGO = ?`, [chave, nota.CODIGO]);
    }
  }

  // Notas do mês no espelho: a primeira saída ativa e as duas primeiras entradas com itens
  const doMes = (entSai) => u.sql(`SELECT E.CODIGO FROM ${T('principal', 'cad_nf_espelho')} E
    JOIN ${T('principal', 'transacoes')} TR ON TR.CODIGO = E.TRANSACAO AND TR.FILIAL = E.FILIAL
    WHERE E.FILIAL = 1 AND DATE_FORMAT(E.DATA_SAIDA_ENTRADA, '%Y-%m') = ? AND E.CANCELADA = 'N' AND TR.ENT_SAI = ?
    AND EXISTS (SELECT 1 FROM ${T('principal', 'mvto_produtos_espelho')} P WHERE P.CHAVE_MVTO = E.CODIGO AND P.TIPO = 'F')
    ORDER BY E.CODIGO LIMIT 2`, [mes, entSai]);
  const [saida] = await doMes('S');
  const entradas = await doMes('E');

  if (saida) {
    await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET CANCELADA = 'S' WHERE CODIGO = ?`, [saida.CODIGO]);
  } else ctx.avisos.push(`Espelho fiscal: nenhuma nota de saída com itens em ${mes} para a diferença.`);

  if (entradas[0]) {
    await u.sql(`UPDATE ${T('principal', 'cad_nf_espelho')} E SET E.VALOR_IPI = 12.5 + (SELECT COALESCE(SUM(T.VALOR_IPI), 0)
      FROM ${T('principal', 'mvto_tributos_espelho')} T WHERE T.CHAVE_MVTO = E.CODIGO) WHERE E.CODIGO = ?`, [entradas[0].CODIGO]);
  } else ctx.avisos.push(`Espelho fiscal: nenhuma nota de entrada com itens em ${mes} para a auditoria.`);

  if (entradas[1]) {
    const [item] = await u.sql(`SELECT ITEM FROM ${T('principal', 'mvto_produtos_espelho')}
      WHERE CHAVE_MVTO = ? AND TIPO = 'F' AND COALESCE(TRIM(CST_PIS), '') <> '50' ORDER BY ITEM LIMIT 1`, [entradas[1].CODIGO]);
    if (item) {
      await u.api('PUT', `/contabil_espelho_fiscal/${entradas[1].CODIGO}`, { itens: [{ item: Number(item.ITEM), cst_pis: '50' }], confirmar_sped: true }, { tolerar: true });
    }
  }
  const [tributada] = await u.sql(`SELECT E.CODIGO FROM ${T('principal', 'cad_nf_espelho')} E
    JOIN ${T('principal', 'transacoes')} TR ON TR.CODIGO = E.TRANSACAO AND TR.FILIAL = E.FILIAL
    WHERE E.FILIAL = 1 AND DATE_FORMAT(E.DATA_SAIDA_ENTRADA, '%Y-%m') = ? AND E.CANCELADA = 'N' AND TR.ENT_SAI = 'E' AND TR.TRIBUT = 'S'
    ORDER BY E.CODIGO LIMIT 1`, [mes]);
  if (tributada) {
    // Primeiro grava o recálculo (a nota fica igual ao serviço de tributação), depois tira R$ 10,00 do primeiro imposto
    // calculado do primeiro item, só no espelho
    await u.api('POST', '/contabil_espelho_fiscal/recalcular', { codigos: [tributada.CODIGO], gravar: true, confirmar_sped: true }, { tolerar: true });
    const [linha] = await u.sql(`SELECT ITEM, VALOR_ICMS, VALOR_PIS, VALOR_COFINS FROM ${T('principal', 'mvto_tributos_espelho')}
      WHERE CHAVE_MVTO = ? AND PROD_SERV = 'P' AND (VALOR_ICMS >= 20 OR VALOR_PIS >= 20 OR VALOR_COFINS >= 20) ORDER BY ITEM LIMIT 1`, [tributada.CODIGO]);
    const coluna = linha && ['VALOR_ICMS', 'VALOR_COFINS', 'VALOR_PIS'].find((c) => Number(linha[c]) >= 20);
    if (coluna) {
      await u.sql(`UPDATE ${T('principal', 'mvto_tributos_espelho')} SET ${coluna} = ${coluna} - 10 WHERE CHAVE_MVTO = ? AND PROD_SERV = 'P' AND ITEM = ?`,
        [tributada.CODIGO, linha.ITEM]);
    } else ctx.avisos.push('Espelho fiscal: a entrada tributada não tem imposto calculado para a diferença do recálculo.');
  } else ctx.avisos.push(`Espelho fiscal: nenhuma entrada com transação tributada em ${mes} para o recálculo.`);
  ctx.contagem[`Notas no espelho fiscal (${mes})`] = Number(notas) || 0;
}

module.exports = { gerar };
