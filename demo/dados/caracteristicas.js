// Características da engenharia (cadastro "caracteristicas" e valores por produto em "carac_prod") para o filtro
// avançado e as colunas da grid de Produtos. Tudo fictício; os produtos são os do gerador de produtos.
// Sozinho: node demo/dados/caracteristicas.js [--limpar]
const u = require('./util');

// [descrição, unidade, tipo]
const CARACTERISTICAS = [
  ['Comprimento', 'MM', 'NUMERO'], ['Largura', 'MM', 'NUMERO'], ['Espessura', 'MM', 'NUMERO'],
  ['Potência', 'W', 'NUMERO'], ['Tensão', 'V', 'TEXTO'], ['Cor', 'UND', 'TEXTO'], ['Material', 'UND', 'TEXTO'],
];

// produto -> { característica: valor }
const VALORES = {
  9: { Comprimento: 6000, Material: 'PVC' }, 10: { Comprimento: 6000, Material: 'PVC' }, 11: { Material: 'PVC' },
  14: { Comprimento: 50000, Material: 'Cobre' }, 21: { Comprimento: 200, Material: 'Aço cromo-vanádio' },
  22: { Comprimento: 5000 }, 23: { Potência: 850, Tensão: '127' }, 24: { Potência: 1400, Tensão: '220' },
  25: { Cor: 'Branco' }, 31: { Material: 'Latão', Cor: 'Cromado' }, 32: { Comprimento: 76, Cor: 'Cromado' },
  33: { Cor: 'Branco', Material: 'Louça' }, 35: { Potência: 5500, Tensão: '220', Cor: 'Branco' },
  36: { Comprimento: 600, Largura: 600, Espessura: 8, Material: 'Cerâmica' },
  37: { Comprimento: 2440, Largura: 1100, Espessura: 6, Material: 'Fibrocimento' },
  39: { Comprimento: 30000 }, 40: { Potência: 50, Tensão: 'Bivolt', Cor: 'Branco frio' },
  41: { Cor: 'Branco' }, 42: { Cor: 'Branco' }, 43: { Cor: 'Gelo' }, 44: { Cor: 'Gelo' }, 45: { Cor: 'Areia' },
};

// Formato do desktop para números: "6000,0000000"
const valorDesktop = (v) => (typeof v === 'number' ? v.toFixed(7).replace('.', ',') : String(v));

async function limpar() {
  await u.sql(`DELETE FROM ${u.T('publico', 'carac_prod')}`);
  await u.sql(`DELETE FROM ${u.T('publico', 'caracteristicas')}`);
}

async function gerar(ctx) {
  const T = u.T;
  const [existentes] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'caracteristicas')}`);
  if (existentes.qtd > 0) {
    const aviso = 'características: já existem no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const codigos = {};
  for (const [descricao, unidade, tipo] of CARACTERISTICAS) {
    const r = await u.sql(`INSERT INTO ${T('publico', 'caracteristicas')} SET DESCRICAO = ?, UNIDADE = ?, TIPO = ?`, [descricao, unidade, tipo]);
    codigos[descricao] = r.insertId;
  }
  const [{ qtd: produtos }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'cad_prod')} WHERE CODIGO IN (?)`, [Object.keys(VALORES).map(Number)]);
  let vinculos = 0;
  for (const [produto, valores] of Object.entries(VALORES)) {
    for (const [carac, valor] of Object.entries(valores)) {
      await u.sql(`INSERT IGNORE INTO ${T('publico', 'carac_prod')} SET PRODUTO = ?, CARAC = ?, VALOR = ?, MULT = 'N'`, [Number(produto), codigos[carac], valorDesktop(valor)]);
      vinculos++;
    }
  }
  if (ctx && ctx.contagem) ctx.contagem['Características da engenharia'] = `${CARACTERISTICAS.length} (${vinculos} valores em ${produtos} produtos)`;
  return vinculos;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    const qtd = await gerar();
    console.log(`características: ${qtd} valores gerados`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
