// Contábil e Escrita > SPED > CIAP: bens do ativo imobilizado fictícios da empresa 1, com uma situação de cada:
//   - produtos de Patrimônio (cad_prod.TIPO 6) e contas do ativo no plano financeiro ligadas ao plano contábil;
//   - compras do ativo com ICMS (transação 10): duas antigas (há 14 e há 8 meses), três no mês passado e uma neste mês
//     (que fica pendente em "Buscar no espelho"), copiadas para o espelho fiscal pela API;
//   - pela API: sincronização, crédito ativado (parcelas geradas), uma parcela alterada, uma baixa por perda e um bem
//     sem crédito; o código do ajuste do crédito (PR020021) nos parâmetros da empresa.
// Reexecutável: o que já existe não é gravado de novo. Roda antes do SPED Fiscal, para o mês passado sair com o bloco G.
const u = require('./util');
const { digitoChave } = require('../../services/contabil/espelho_fiscal_auditoria');

const BENS = ['Empilhadeira elétrica 1,5 t', 'Esteira transportadora 6 m', 'Serra de bancada industrial', 'Paleteira elétrica', 'Compressor de ar 10 pés', 'Balança de plataforma 500 kg'];
// [bem, meses atrás, número da nota, valor, alíquota do ICMS, DIFAL]
const COMPRAS = [[0, 14, 61001, 96000, 12, 0], [1, 8, 61002, 24000, 12, 0], [2, 1, 61003, 18500, 19.5, 0], [3, 1, 61004, 12900, 12, 967.5], [4, 1, 61005, 7300, 12, 0], [5, 0, 61006, 4200, 19.5, 0]];

const mesAtras = (n) => { const [a, m] = u.dia(0).split('-').map(Number); const t = a * 12 + m - 1 - n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };

/** Copia uma linha trocando os campos informados; sem a chave automática. Devolve o código gerado. */
async function copiar(banco, tabela, onde, valores, automatica) {
  const [linha] = await u.sql(`SELECT * FROM ${u.T(banco, tabela)} WHERE ${onde} LIMIT 1`);
  if (!linha) return null;
  const nova = { ...linha, ...valores };
  if (automatica) delete nova[automatica];
  return u.inserir(banco, tabela, [nova]);
}

async function contas(T) {
  const criadas = [];
  for (const [nome, contabil] of [['Máquinas e equipamentos', '1.2.3.01.901'], ['Equipamentos do depósito', '1.2.3.01.902']]) {
    let [pc] = await u.sql(`SELECT ID_PLANO, CODIGO FROM ${T('principal', 'plano_contabil')} WHERE COD_CONTABIL = ?`, [contabil]);
    if (!pc) {
      const [{ prox }] = await u.sql(`SELECT COALESCE(MAX(CODIGO), 0) + 1 prox FROM ${T('principal', 'plano_contabil')}`);
      await u.sql(`INSERT INTO ${T('principal', 'plano_contabil')} (FILIAL, CODIGO, NOME, ANA_SIN, NIVEL, COD_CONTABIL, TIPO_CONTA, DATA_CADASTRO, DATA_ALTERACAO) VALUES (1, ?, ?, 'A', 5, ?, 'A', CURDATE(), CURDATE())`, [prox, nome, contabil]);
      pc = { CODIGO: prox };
    }
    let [pf] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE COD_CONTABIL = ?`, [contabil]);
    if (!pf) {
      const r = await u.sql(`INSERT INTO ${T('principal', 'plano_financeiro')} (NOME, COD_CONTABIL, TIPO_CONTA, ID_CODIGO_CONTABIL, DATA_CADASTRO) VALUES (?, ?, 'A', ?, CURDATE())`, [nome, contabil, pc.CODIGO]);
      pf = { CODIGO: r.insertId };
    }
    criadas.push(Number(pf.CODIGO));
  }
  return criadas;
}

async function produto(T, nome) {
  const [p] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO = ?`, [nome]);
  if (p) return Number(p.CODIGO);
  const codigo = await copiar('publico', 'cad_prod', 'CODIGO = 12', { DESCRICAO: nome, TIPO: 6 }, 'CODIGO');
  const [un] = await u.sql(`SELECT * FROM ${T('publico', 'unid_prod')} WHERE PRODUTO = 12 ORDER BY ITEM LIMIT 1`);
  if (un) await u.inserir('publico', 'unid_prod', [Object.fromEntries(Object.entries({ ...un, PRODUTO: codigo }).filter(([c]) => c !== 'CODIGO'))]);
  return codigo;
}

async function compra(T, cnpj, codigoProduto, [, meses, numero, valor, aliquota, difal], plano, centro) {
  const [ja] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE FILIAL = 1 AND TRANSACAO = 10 AND NUMERO_NF = ?`, [numero]);
  if (ja) return;
  const data = `${mesAtras(meses)}-05`;
  const icms = Math.round(valor * aliquota) / 100;
  const base = `41${data.slice(2, 4)}${data.slice(5, 7)}${cnpj}55001${String(numero).padStart(9, '0')}1${String(numero).padStart(8, '0')}`;
  const cfop = aliquota === 12 ? '2.551' : '1.551';
  const [{ prox }] = await u.sql(`SELECT MAX(CODIGO) + 1 prox FROM ${T('principal', 'cad_nf')}`);
  await copiar('principal', 'cad_nf', 'CODIGO = 99064', {
    CODIGO: prox, NUMERO_NF: numero, CHAVE_NFE: base + digitoChave(base), TRANSACAO: 10, CFOP: cfop, DEPART: centro, CENTRO_CUSTO: plano, BASE_ICMS: valor, VALOR_ICMS: icms, TOTAL_PRODUTOS: valor, TOTAL_NF: valor,
    DATA_EMISSAO: data, DATA_SAIDA_ENTRADA: data, OBSERVACOES: 'Demo CIAP', DATA_CADASTRO: `${data} 08:00:00`, VALOR_DIFAL: difal,
  });
  await copiar('principal', 'mvto_produtos', 'CHAVE_MVTO = 99064 AND ITEM = 1', {
    CHAVE_MVTO: prox, PRODUTO: codigoProduto, QUANTIDADE: 1, VALOR_UNITARIO: valor, TOTAL: valor, CFOP: cfop, CST: '000', ALIQ_ICMS: aliquota, INCI_ICMS: 100, DATA_MVTO: data, VALOR_DIFAL: difal,
  }, 'CODIGO');
  await copiar('principal', 'mvto_tributos', 'CHAVE_MVTO = 99064 AND ITEM = 1', { CHAVE_MVTO: prox, PRODUTO: codigoProduto, BASE_ICMS: valor, VALOR_ICMS: icms }, 'CODIGO');
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('sped_efd', 'prod_ciap'))) { ctx.avisos.push('CIAP: o banco demo não tem sped_efd.prod_ciap (rode demo/criar_bancos.sh e scripts_banco/script_ciap.sql).'); return; }
  const [modelo] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE CODIGO = 99064`);
  if (!modelo) { ctx.avisos.push('CIAP: a nota de uso e consumo 99064 (apuração fiscal) não existe, e é o modelo das compras.'); return; }
  const [empresa] = await u.sql(`SELECT CNPJ FROM ${T('principal', 'empresas')} WHERE FILIAL = 1`);
  const cnpj = String(empresa.CNPJ).replace(/\D/g, '').padStart(14, '0').slice(-14);
  const [maquinas, deposito] = await contas(T);
  await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET sped_ajuste_ciap = 'PR020021' WHERE empresa_id = 1 AND IFNULL(sped_ajuste_ciap, '') = ''`);
  const codigos = [];
  for (const nome of BENS) codigos.push(await produto(T, nome));
  // O bem 5 (compressor) vem sem centro de custo, para mostrar o que falta ao ativar o crédito
  for (const c of COMPRAS) await compra(T, cnpj, codigos[c[0]], c, c[0] === 1 || c[0] === 3 ? deposito : maquinas, c[0] === 4 ? 0 : 2);
  for (const n of [14, 8, 1]) {
    await u.api('POST', '/contabil_espelho_fiscal/sincronizar', { filiais: [1], mes: mesAtras(n) }, { tolerar: true });
    await u.api('POST', '/contabil_ciap/sincronizar', { filiais: [1], mes: mesAtras(n) }, { tolerar: true });
  }
  await u.api('POST', '/contabil_espelho_fiscal/sincronizar', { filiais: [1], mes: mesAtras(0) }, { tolerar: true });

  const lista = (await u.api('GET', '/contabil_ciap?filial=1&limit=-1', undefined, { tolerar: true })) || { data: [] };
  const bem = (i) => lista.data.find((b) => b.produto === codigos[i]);
  const ativar = [0, 1, 2].map(bem).filter((b) => b && b.situacao === 'N');
  if (ativar.length) await u.api('POST', '/contabil_ciap/creditar', { codigos: ativar.map((b) => b.codigo), creditar: 'S' }, { tolerar: true });
  const esteira = bem(1);
  if (esteira && !['B'].includes(esteira.situacao)) await u.api('POST', `/contabil_ciap/${esteira.codigo}/baixa`, { tipo: 'PE', data: `${mesAtras(1)}-20`, apropriar: 'S' }, { tolerar: true });
  const serra = bem(2);
  if (serra && ativar.includes(serra)) {
    const completo = await u.api('GET', `/contabil_ciap/${serra.codigo}`, undefined, { tolerar: true });
    const terceira = completo && completo.parcelas.find((p) => p.numero === 3);
    if (terceira) await u.api('PUT', `/contabil_ciap/parcelas/${terceira.id}`, { valor_icms: terceira.valor_icms - 0.16, valor_difal: 0, tipo: 'SI' }, { tolerar: true });
  }
  const total = await u.api('GET', '/contabil_ciap?somente_total=1', undefined, { tolerar: true });
  ctx.contagem['Bens no CIAP'] = (total && total.total) || 0;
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
